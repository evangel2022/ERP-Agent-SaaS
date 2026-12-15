/**
 * OSS 0.3.0 — Inventory Intelligence routes.
 *
 *   GET  /api/inventory/intelligence/risk          risk analysis (P0)
 *   GET  /api/inventory/intelligence/replenishment replenishment suggestions (P1)
 *   GET  /api/inventory/intelligence/policies      configured policies
 *   PUT  /api/inventory/intelligence/policies      upsert a policy (write:stock)
 *   GET  /api/inventory/drafts                     list drafts (P2)
 *   POST /api/inventory/drafts                     create draft
 *   GET  /api/inventory/drafts/:id                 draft detail
 *   PATCH /api/inventory/drafts/:id                edit draft
 *   POST /api/inventory/drafts/:id/request-approval
 *   POST /api/inventory/drafts/:id/reject
 *   POST /api/inventory/drafts/:id/cancel
 *   POST /api/inventory/drafts/:id/execute         (P3: approval-bound execution)
 */
import { getRoute, postRoute, patchRoute } from "../http.js";
import { all, get, run } from "../db/client.js";
import { badRequest, conflict, notFound } from "../lib/errors.js";
import { requirePermission } from "../lib/auth.js";
import { appendAudit } from "../lib/audit.js";
import { asObject, str, int, num, requireId } from "../lib/validate.js";
import { nowIso } from "../lib/util.js";
import { analyzeInventoryRisk, replenishmentSuggestions } from "../inventory/service.js";
import {
  createDraft, editDraft, loadDraft, requestDraftApproval, rejectDraft, cancelDraft, executeDraft,
} from "../inventory/purchase-drafts.js";

export function registerInventoryIntelligenceRoutes(): void {
  // ---------------------------------------------------------------- P0 risk --
  getRoute("/api/inventory/intelligence/risk", (ctx) => {
    const t = ctx.session!.tenantId;
    const warehouseId = ctx.query.get("warehouseId") || undefined;
    const category = ctx.query.get("category") || undefined;
    const risk = ctx.query.get("risk") || undefined;
    const includeOk = ctx.query.get("includeOk");
    const result = analyzeInventoryRisk(t, {
      warehouseId, category, risk,
      includeOk: includeOk === null ? undefined : includeOk !== "0",
    });
    return result;
  }, { perm: "read:all" });

  // -------------------------------------------------------- P1 replenishment --
  getRoute("/api/inventory/intelligence/replenishment", (ctx) => {
    const t = ctx.session!.tenantId;
    const warehouseId = ctx.query.get("warehouseId") || undefined;
    const category = ctx.query.get("category") || undefined;
    return replenishmentSuggestions(t, { warehouseId, category });
  }, { perm: "read:all" });

  // --------------------------------------------------------------- policies --
  getRoute("/api/inventory/intelligence/policies", (ctx) => {
    const t = ctx.session!.tenantId;
    const rows = all<Record<string, unknown>>(
      `SELECT pol.*, p.sku, p.name AS product_name, w.code AS warehouse_code
       FROM inventory_procurement_policies pol
       LEFT JOIN products p ON p.id = pol.product_id
       LEFT JOIN warehouses w ON w.id = pol.warehouse_id
       WHERE pol.tenant_id = ? ORDER BY p.sku, w.code`, t);
    return {
      policies: rows.map((r) => ({
        productId: r.product_id, sku: r.sku, productName: r.product_name,
        warehouseId: r.warehouse_id, warehouseCode: r.warehouse_code,
        safetyStock: r.safety_stock, minOrderQty: r.min_order_qty, packMultiple: r.pack_multiple,
        preferredSupplierId: r.preferred_supplier_id, leadDaysOverride: r.lead_days_override,
        updatedBy: r.updated_by, updatedAt: r.updated_at,
      })),
    };
  }, { perm: "read:all" });

  postRoute("/api/inventory/intelligence/policies", (ctx) => {
    requirePermission(ctx.session!, "write:stock");
    const t = ctx.session!.tenantId;
    const body = asObject(ctx.body);
    const productId = requireId(str(body, "productId"), "productId");
    const warehouseId = requireId(str(body, "warehouseId"), "warehouseId");
    if (!get("SELECT 1 FROM products WHERE tenant_id=? AND id=?", t, productId)) throw notFound("产品不存在");
    if (!get("SELECT 1 FROM warehouses WHERE tenant_id=? AND id=?", t, warehouseId)) throw notFound("仓库不存在");
    const safetyStock = int(body, "safetyStock", { min: 0, max: 10_000_000 });
    const minOrderQty = int(body, "minOrderQty", { min: 1, max: 10_000_000 });
    const packMultiple = int(body, "packMultiple", { min: 1, max: 10_000_000 });
    const leadDays = body.leadDaysOverride === undefined || body.leadDaysOverride === null
      ? null : int(body, "leadDaysOverride", { min: 0, max: 3650 });
    const preferred = str(body, "preferredSupplierId", { optional: true }) || null;
    if (preferred && !get("SELECT 1 FROM suppliers WHERE tenant_id=? AND id=?", t, preferred)) throw notFound("供应商不存在");
    run(
      `INSERT INTO inventory_procurement_policies (tenant_id, product_id, warehouse_id, safety_stock, min_order_qty, pack_multiple, preferred_supplier_id, lead_days_override, updated_by, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(tenant_id, product_id, warehouse_id) DO UPDATE SET
         safety_stock=excluded.safety_stock, min_order_qty=excluded.min_order_qty, pack_multiple=excluded.pack_multiple,
         preferred_supplier_id=excluded.preferred_supplier_id, lead_days_override=excluded.lead_days_override,
         updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
      t, productId, warehouseId, safetyStock, minOrderQty, packMultiple, preferred, leadDays, ctx.session!.email, nowIso(),
    );
    appendAudit({
      tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "PROCUREMENT_POLICY_UPDATED",
      object: `${productId}@${warehouseId}`,
      detail: `safety=${safetyStock} minOrder=${minOrderQty} pack=${packMultiple} leadDays=${leadDays ?? "default"}`,
    });
    return { ok: true };
  }, { perm: "write:stock" });

  // ---------------------------------------------------------- P2 drafts list --
  getRoute("/api/inventory/drafts", (ctx) => {
    const t = ctx.session!.tenantId;
    const status = ctx.query.get("status") || "";
    const rows = all<Record<string, unknown>>(
      `SELECT d.*, s.name AS supplier_name, w.code AS warehouse_code
       FROM inventory_purchase_drafts d
       LEFT JOIN suppliers s ON s.id = d.supplier_id AND s.tenant_id = d.tenant_id
       LEFT JOIN warehouses w ON w.id = d.warehouse_id AND w.tenant_id = d.tenant_id
       WHERE d.tenant_id = ? ORDER BY d.created_at DESC`, t);
    const drafts = rows
      .filter((r) => !status || String(r.status) === status)
      .map((r) => ({
        id: r.id, number: r.number, supplierId: r.supplier_id, supplierName: r.supplier_name,
        warehouseId: r.warehouse_id, warehouseCode: r.warehouse_code, status: r.status,
        currency: r.currency, total: Number(r.total_cents ?? 0) / 100,
        totalCents: Number(r.total_cents ?? 0),
        pricingComplete: Number(r.pricing_complete ?? 0) === 1,
        note: r.note, approvalId: r.approval_id, purchaseOrderId: r.purchase_order_id,
        result: r.result_json ? JSON.parse(String(r.result_json)) : null,
        error: r.error, createdBy: r.created_by, createdAt: r.created_at,
        updatedAt: r.updated_at, executedAt: r.executed_at,
      }));
    return { drafts, counts: rows.reduce<Record<string, number>>((acc, r) => {
      acc[String(r.status)] = (acc[String(r.status)] ?? 0) + 1; return acc;
    }, {}) };
  }, { perm: "read:all" });

  getRoute("/api/inventory/drafts/:id", (ctx) => {
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "draft id");
    const draft = loadDraft(t, id);
    if (!draft) throw notFound("采购草稿不存在");
    return { draft: mapDraft(draft) };
  }, { perm: "read:all" });

  // ------------------------------------------------------- P2 create / edit --
  postRoute("/api/inventory/drafts", (ctx) => {
    requirePermission(ctx.session!, "write:orders");
    const t = ctx.session!.tenantId;
    const body = asObject(ctx.body);
    const supplierId = requireId(str(body, "supplierId"), "supplierId");
    const warehouseId = requireId(str(body, "warehouseId"), "warehouseId");
    const items = parseItems(body.items);
    const result = createDraft({
      tenantId: t, actor: ctx.session!.email, actorName: ctx.session!.name,
      supplierId, warehouseId, note: str(body, "note", { optional: true }),
      idempotencyKey: (() => { const k = str(body, "idempotencyKey", { optional: true }); return k ? k : undefined; })(),
      items,
    });
    return { draft: mapDraft(result.draft), created: result.created, duplicate: result.duplicate ?? false };
  }, { perm: "write:orders" });

  patchRoute("/api/inventory/drafts/:id", (ctx) => {
    requirePermission(ctx.session!, "write:orders");
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "draft id");
    const body = asObject(ctx.body);
    const items = parseItems(body.items);
    const draft = editDraft({
      tenantId: t, actor: ctx.session!.email, draftId: id,
      supplierId: str(body, "supplierId", { optional: true }) || undefined,
      warehouseId: str(body, "warehouseId", { optional: true }) || undefined,
      note: str(body, "note", { optional: true }),
      items,
    });
    return { draft: mapDraft(draft) };
  }, { perm: "write:orders" });

  // --------------------------------------------------------- P3 approval flow --
  postRoute("/api/inventory/drafts/:id/request-approval", (ctx) => {
    requirePermission(ctx.session!, "write:orders");
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "draft id");
    const result = requestDraftApproval({ tenantId: t, actor: ctx.session!.email, draftId: id });
    return { draft: mapDraft(result.draft), approvalId: result.approvalId };
  }, { perm: "write:orders" });

  postRoute("/api/inventory/drafts/:id/reject", (ctx) => {
    requirePermission(ctx.session!, "write:approvals");
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "draft id");
    const body = ctx.body === undefined || ctx.body === null ? {} : asObject(ctx.body);
    const draft = rejectDraft({ tenantId: t, actor: ctx.session!.email, draftId: id, reason: str(body, "reason", { optional: true }) });
    return { draft: mapDraft(draft) };
  }, { perm: "write:approvals" });

  postRoute("/api/inventory/drafts/:id/cancel", (ctx) => {
    requirePermission(ctx.session!, "write:orders");
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "draft id");
    const draft = cancelDraft({ tenantId: t, actor: ctx.session!.email, draftId: id });
    return { draft: mapDraft(draft) };
  }, { perm: "write:orders" });

  postRoute("/api/inventory/drafts/:id/execute", (ctx) => {
    requirePermission(ctx.session!, "write:orders");
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "draft id");
    const body = asObject(ctx.body);
    const approvalId = requireId(str(body, "approvalId"), "approvalId");
    const result = executeDraft({ tenantId: t, actor: ctx.session!.email, draftId: id, approvalId });
    return { draft: mapDraft(result.draft), purchaseOrderId: result.purchaseOrderId, duplicate: result.duplicate ?? false };
  }, { perm: "write:orders" });
}

function parseItems(raw: unknown): Array<{ productId: string; qty: number; unitPriceCents?: number | null; note?: string }> {
  if (!Array.isArray(raw) || raw.length === 0) throw badRequest("items 必须是非空数组");
  return raw.map((r) => {
    const o = r as Record<string, unknown>;
    const productId = requireId(str(o, "productId"), "productId");
    const qty = int(o, "qty", { min: 1, max: 10_000_000 });
    let unitPriceCents: number | null | undefined = undefined;
    if (o.unitPrice !== undefined && o.unitPrice !== null && o.unitPrice !== "") {
      unitPriceCents = Math.round(num(o, "unitPrice", { min: 0 }) * 100);
    } else if (o.unitPriceCents !== undefined && o.unitPriceCents !== null) {
      unitPriceCents = int(o, "unitPriceCents", { min: 0, max: 100_000_000_000 });
    }
    return { productId, qty, unitPriceCents, note: str(o, "note", { optional: true }) };
  });
}

function mapDraft(d: ReturnType<typeof loadDraft> & object) {
  return {
    id: d.id, number: d.number,
    supplierId: d.supplierId, supplierName: d.supplierName ?? null,
    warehouseId: d.warehouseId, warehouseCode: d.warehouseCode ?? null,
    status: d.status, currency: d.currency,
    total: d.totalCents / 100, totalCents: d.totalCents,
    pricingComplete: d.pricingComplete === 1,
    note: d.note, approvalId: d.approvalId, approvalDigest: d.approvalDigest,
    purchaseOrderId: d.purchaseOrderId,
    result: d.resultJson ? JSON.parse(d.resultJson) : null,
    error: d.error, createdBy: d.createdBy,
    createdAt: d.createdAt, updatedAt: d.updatedAt, executedAt: d.executedAt,
    items: (d.items ?? []).map((i) => ({
      id: i.id, productId: i.productId, sku: i.sku ?? null, productName: i.productName ?? null,
      qty: i.qty, unitPrice: i.unitPriceCents === null ? null : i.unitPriceCents / 100,
      unitPriceCents: i.unitPriceCents, amount: i.amountCents / 100, amountCents: i.amountCents,
      pricingStatus: i.pricingStatus, note: i.note ?? null,
    })),
  };
}


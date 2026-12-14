/** Stock balances, movements, and the atomic stock mutation helper. */
import { getRoute, postRoute } from "../http.js";
import { all, get, run, withTransaction } from "../db/client.js";
import { notFound, conflict, unprocessable } from "../lib/errors.js";
import { requirePermission } from "../lib/auth.js";
import { appendAudit } from "../lib/audit.js";
import { asObject, str, int, oneOf, requireId } from "../lib/validate.js";
import { nowIso, uuid } from "../lib/util.js";

export interface StockAdjustment {
  productId: string;
  warehouseId: string;
  delta: number;
  kind: "receipt" | "issue" | "adjustment" | "return";
  reference?: string;
  tenantId: string;
}

/**
 * Apply a stock movement atomically.
 *  - `issue`/negative delta must not drive on_hand below zero
 *  - the balance row is locked inside a transaction via BEGIN IMMEDIATE
 *  - a movement row is always written for traceability
 */
export function applyStockMovement(adj: StockAdjustment): { onHand: number; movementId: string } {
  return withTransaction((db) => {
    const bal = db
      .prepare("SELECT on_hand, allocated FROM stock_balances WHERE tenant_id=? AND product_id=? AND warehouse_id=?")
      .get(adj.tenantId, adj.productId, adj.warehouseId) as { on_hand: number; allocated: number } | undefined;
    if (!bal) throw unprocessable("库存记录不存在（产品未在该仓库建账）");
    const nextOnHand = Number(bal.on_hand) + adj.delta;
    if (nextOnHand < 0) {
      throw conflict(`库存不足：当前 ${bal.on_hand}，需要 ${Math.abs(adj.delta)}`);
    }
    run(
      "UPDATE stock_balances SET on_hand = ?, updated_at = ? WHERE tenant_id=? AND product_id=? AND warehouse_id=?",
      nextOnHand, nowIso(), adj.tenantId, adj.productId, adj.warehouseId,
    );
    const movementId = uuid();
    run(
      "INSERT INTO stock_movements (id, tenant_id, product_id, warehouse_id, delta, kind, reference, created_at) VALUES (?,?,?,?,?,?,?,?)",
      movementId, adj.tenantId, adj.productId, adj.warehouseId, adj.delta, adj.kind, adj.reference ?? null, nowIso(),
    );
    return { onHand: nextOnHand, movementId };
  });
}

export function registerStockRoutes(): void {
  getRoute("/api/inventory", (ctx) => {
    const t = ctx.session!.tenantId;
    const rows = all<Record<string, unknown>>(
      `SELECT sb.product_id, sb.warehouse_id, sb.on_hand, sb.allocated, sb.reorder_point,
              p.sku, p.name AS product_name, p.category, p.unit, p.cost_cents,
              w.name AS warehouse_name, w.code AS warehouse_code
       FROM stock_balances sb
       JOIN products p ON p.id = sb.product_id
       JOIN warehouses w ON w.id = sb.warehouse_id
       WHERE sb.tenant_id = ? ORDER BY p.sku, w.code`, t);
    const items = rows.map((r) => ({
      productId: r.product_id, warehouseId: r.warehouse_id,
      sku: r.sku, name: r.product_name, category: r.category, unit: r.unit,
      warehouse: r.warehouse_name, warehouseCode: r.warehouse_code,
      onHand: r.on_hand, allocated: r.allocated,
      available: Number(r.on_hand) - Number(r.allocated),
      reorderPoint: r.reorder_point,
      value: Number(r.on_hand) * Number(r.cost_cents ?? 0) / 100,
      belowReorder: Number(r.on_hand) < Number(r.reorder_point),
    }));
    const low = items.filter((i) => i.belowReorder);
    return {
      items,
      summary: {
        skus: new Set(items.map((i) => i.productId)).size,
        totalOnHand: items.reduce((a, i) => a + Number(i.onHand), 0),
        totalValue: items.reduce((a, i) => a + i.value, 0),
        belowReorder: low.length,
      },
      alerts: low.map((i) => ({
        productId: i.productId, sku: i.sku, name: i.name,
        onHand: i.onHand, reorderPoint: i.reorderPoint,
        shortfall: Math.max(0, Number(i.reorderPoint) - Number(i.onHand)),
        suggestedQty: Math.max(0, Number(i.reorderPoint) * 2 - Number(i.onHand)),
      })),
    };
  }, { perm: "read:all" });

  getRoute("/api/inventory/movements", (ctx) => {
    const t = ctx.session!.tenantId;
    const limit = Math.min(500, Number(ctx.query.get("limit") ?? 100));
    const rows = all<Record<string, unknown>>(
      `SELECT m.id, m.delta, m.kind, m.reference, m.created_at, m.product_id, m.warehouse_id,
              p.sku, p.name AS product_name, w.name AS warehouse_name
       FROM stock_movements m
       JOIN products p ON p.id = m.product_id
       JOIN warehouses w ON w.id = m.warehouse_id
       WHERE m.tenant_id = ? ORDER BY m.created_at DESC LIMIT ?`, t, limit);
    return {
      movements: rows.map((r) => ({
        id: r.id, productId: r.product_id, warehouseId: r.warehouse_id,
        sku: r.sku, product: r.product_name, warehouse: r.warehouse_name,
        delta: r.delta, kind: r.kind, reference: r.reference, createdAt: r.created_at,
      })),
    };
  }, { perm: "read:all" });

  postRoute("/api/inventory/adjust", (ctx) => {
    requirePermission(ctx.session!, "write:stock");
    const body = asObject(ctx.body);
    const t = ctx.session!.tenantId;
    const productId = requireId(str(body, "productId"), "productId");
    const warehouseId = requireId(str(body, "warehouseId"), "warehouseId");
    const delta = int(body, "delta");
    if (delta === 0) throw unprocessable("调增量不能为 0");
    const kind = oneOf(body, "kind", ["receipt", "issue", "adjustment", "return"] as const);
    const reference = str(body, "reference", { optional: true });
    if (!get("SELECT 1 FROM products WHERE tenant_id=? AND id=?", t, productId)) throw notFound("产品不存在");
    if (!get("SELECT 1 FROM warehouses WHERE tenant_id=? AND id=?", t, warehouseId)) throw notFound("仓库不存在");
    const result = applyStockMovement({ tenantId: t, productId, warehouseId, delta, kind, reference });
    appendAudit({
      tenantId: t, actor: ctx.session!.email, actorKind: "human",
      event: "STOCK_ADJUSTED", object: `${productId}@${warehouseId}`,
      detail: `${kind} ${delta > 0 ? "+" : ""}${delta} → ${result.onHand}`,
    });
    return { ok: true, onHand: result.onHand, movementId: result.movementId };
  }, { perm: "write:stock" });
}

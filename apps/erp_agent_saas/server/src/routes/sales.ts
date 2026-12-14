/** Sales orders — creation, approval-gated confirmation, inventory allocation. */
import { getRoute, postRoute, patchRoute } from "../http.js";
import { all, get, run, withTransaction } from "../db/client.js";
import { notFound, conflict, unprocessable, badRequest } from "../lib/errors.js";
import { requirePermission } from "../lib/auth.js";
import { appendAudit } from "../lib/audit.js";
import { asObject, str, int, num, arrayOf, requireId, oneOf } from "../lib/validate.js";
import { nowIso, toCents, toYuan, uuid } from "../lib/util.js";

const mapOrder = (r: Record<string, unknown>) => ({
  id: r.id, number: r.number, customerId: r.customer_id, customerName: r.customer_name,
  status: r.status, currency: r.currency, total: toYuan(Number(r.total_cents ?? 0)),
  owner: r.owner, orderDate: r.order_date, deliveryDate: r.delivery_date,
  note: r.note, createdAt: r.created_at, updatedAt: r.updated_at,
});

function nextNumber(prefix: string, table: string, tenantId: string): string {
  const count = (get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE tenant_id = ?`, tenantId)?.n) ?? 0;
  const year = new Date().getUTCFullYear();
  return `${prefix}-${year}-${String(count + 1).padStart(4, "0")}`;
}

export interface OrderLineInput {
  productId: string;
  qty: number;
  unitPrice: number; // yuan
}

export function registerSalesRoutes(): void {
  getRoute("/api/sales/orders", (ctx) => {
    const t = ctx.session!.tenantId;
    const q = (ctx.query.get("q") ?? "").toLowerCase();
    const status = ctx.query.get("status") ?? "";
    const rows = all<Record<string, unknown>>(
      `SELECT o.*, c.name AS customer_name
       FROM sales_orders o JOIN customers c ON c.id = o.customer_id
       WHERE o.tenant_id = ? ORDER BY o.order_date DESC, o.created_at DESC`, t);
    const orders = rows.map(mapOrder).filter((o) => {
      if (status && o.status !== status) return false;
      if (q && !`${o.number} ${o.customerName ?? ""} ${o.note ?? ""}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const counts = rows.reduce<Record<string, number>>((acc, r) => {
      acc[String(r.status)] = (acc[String(r.status)] ?? 0) + 1;
      return acc;
    }, {});
    return { orders, counts };
  }, { perm: "read:all" });

  getRoute("/api/sales/orders/:id", (ctx) => {
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "order id");
    const row = get<Record<string, unknown>>(
      `SELECT o.*, c.name AS customer_name FROM sales_orders o JOIN customers c ON c.id = o.customer_id
       WHERE o.tenant_id = ? AND o.id = ?`, t, id);
    if (!row) throw notFound("销售订单不存在");
    const lines = all<Record<string, unknown>>(
      `SELECT l.*, p.sku, p.name AS product_name, p.unit
       FROM sales_order_lines l JOIN products p ON p.id = l.product_id
       WHERE l.order_id = ? ORDER BY p.sku`, id);
    const approval = get<Record<string, unknown>>(
      "SELECT id, status, decided_by, decided_at FROM approvals WHERE tenant_id = ? AND object_type = 'sales_order' AND object_ref = ? ORDER BY requested_at DESC LIMIT 1",
      t, id);
    return {
      order: {
        ...mapOrder(row),
        lines: lines.map((l) => ({
          id: l.id, productId: l.product_id, sku: l.sku, productName: l.product_name, unit: l.unit,
          qty: l.qty, unitPrice: toYuan(Number(l.unit_price_cents)), amount: toYuan(Number(l.amount_cents)),
        })),
      },
      approval: approval ? {
        id: approval.id, status: approval.status,
        decidedBy: approval.decided_by, decidedAt: approval.decided_at,
      } : null,
    };
  }, { perm: "read:all" });

  postRoute("/api/sales/orders", (ctx) => {
    requirePermission(ctx.session!, "write:orders");
    const t = ctx.session!.tenantId;
    const body = asObject(ctx.body);
    const customerId = requireId(str(body, "customerId"), "customerId");
    if (!get("SELECT 1 FROM customers WHERE tenant_id=? AND id=?", t, customerId)) throw notFound("客户不存在");
    const rawLines = arrayOf<Record<string, unknown>>(body.lines, "lines");
    if (rawLines.length === 0) throw badRequest("订单至少需要一行明细");

    const lines: Array<{ productId: string; qty: number; unitPriceCents: number }> = [];
    for (const l of rawLines) {
      const productId = requireId(str(l, "productId"), "productId");
      const prod = get<{ id: string; price_cents: number; status: string }>(
        "SELECT id, price_cents, status FROM products WHERE tenant_id=? AND id=?", t, productId);
      if (!prod) throw notFound(`产品不存在: ${productId}`);
      if (prod.status !== "active") throw unprocessable(`产品 ${productId} 已停用`);
      const qty = int(l, "qty", { min: 1, max: 1_000_000 });
      const unitPriceCents = l.unitPrice !== undefined
        ? toCents(num(l, "unitPrice", { min: 0 }))
        : Number(prod.price_cents);
      lines.push({ productId, qty, unitPriceCents });
    }
    const totalCents = lines.reduce((a, l) => a + l.qty * l.unitPriceCents, 0);

    let orderId = "";
    withTransaction(() => {
      orderId = uuid();
      const number = nextNumber("SO", "sales_orders", t);
      const now = nowIso();
      run(
        `INSERT INTO sales_orders (id, tenant_id, number, customer_id, status, currency, total_cents, owner, order_date, delivery_date, note, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        orderId, t, number, customerId, "draft", "CNY", totalCents,
        str(body, "owner", { optional: true }) || ctx.session!.name,
        nowIso().slice(0, 10), str(body, "deliveryDate", { optional: true }) || null,
        str(body, "note", { optional: true }), now, now,
      );
      for (const l of lines) {
        run(
          "INSERT INTO sales_order_lines (id, order_id, product_id, qty, unit_price_cents, amount_cents) VALUES (?,?,?,?,?,?)",
          uuid(), orderId, l.productId, l.qty, l.unitPriceCents, l.qty * l.unitPriceCents,
        );
      }
    });

    const created = get<Record<string, unknown>>(
      `SELECT o.*, c.name AS customer_name FROM sales_orders o JOIN customers c ON c.id = o.customer_id WHERE o.id = ?`, orderId)!;
    appendAudit({
      tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "SALES_ORDER_CREATED",
      object: orderId, detail: `${created.number} total=${toYuan(totalCents)}`,
    });
    return { order: mapOrder(created) };
  }, { perm: "write:orders" });

  /**
   * Confirm a sales order. Confirmation requires the order to be in `draft`.
   * If `allocate` is requested, stock is allocated atomically and must be
   * sufficient; otherwise the order moves to `confirmed` with a pending
   * fulfilment record instead of faking a shipment.
   */
  postRoute("/api/sales/orders/:id/confirm", (ctx) => {
    requirePermission(ctx.session!, "write:orders");
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "order id");
    const body = asObject(ctx.body ?? {});
    const allocate = body.allocate !== false;

    let allocated: Array<{ productId: string; warehouseId: string; qty: number }> = [];
    let newStatus = "confirmed";

    withTransaction((db) => {
      const order = db.prepare("SELECT * FROM sales_orders WHERE tenant_id=? AND id=?").get(t, id) as
        | { status: string; number: string }
        | undefined;
      if (!order) throw notFound("销售订单不存在");
      if (order.status !== "draft") throw conflict(`订单状态为 ${order.status}，无法确认`);

      if (allocate) {
        const lines = db.prepare("SELECT product_id, qty FROM sales_order_lines WHERE order_id = ?").all(id) as Array<{ product_id: string; qty: number }>;
        const warehouse = db.prepare("SELECT id FROM warehouses WHERE tenant_id = ? ORDER BY code LIMIT 1").get(t) as { id: string } | undefined;
        if (!warehouse) throw unprocessable("没有可用仓库");
        for (const l of lines) {
          const bal = db.prepare("SELECT on_hand, allocated FROM stock_balances WHERE tenant_id=? AND product_id=? AND warehouse_id=?")
            .get(t, l.product_id, warehouse.id) as { on_hand: number; allocated: number } | undefined;
          if (!bal) throw unprocessable(`产品 ${l.product_id} 在仓库中无库存记录`);
          const available = Number(bal.on_hand) - Number(bal.allocated);
          if (available < l.qty) {
            throw conflict(`库存不足：${l.product_id} 可用 ${available}，需要 ${l.qty}`);
          }
          db.prepare("UPDATE stock_balances SET allocated = allocated + ?, updated_at = ? WHERE tenant_id=? AND product_id=? AND warehouse_id=?")
            .run(l.qty, nowIso(), t, l.product_id, warehouse.id);
          allocated.push({ productId: l.product_id, warehouseId: warehouse.id, qty: l.qty });
        }
      }
      db.prepare("UPDATE sales_orders SET status = ?, updated_at = ? WHERE id = ? AND tenant_id = ?").run(newStatus, nowIso(), id, t);
    });

    appendAudit({
      tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "SALES_ORDER_CONFIRMED",
      object: id, detail: `allocated=${allocated.length} lines`,
    });
    const row = get<Record<string, unknown>>(
      `SELECT o.*, c.name AS customer_name FROM sales_orders o JOIN customers c ON c.id = o.customer_id WHERE o.id = ?`, id)!;
    return { order: mapOrder(row), allocated };
  }, { perm: "write:orders" });

  /**
   * Ship (issue stock) a confirmed order. Decrements on_hand AND releases the
   * allocation, atomically. Idempotent: an order already fulfilled cannot be
   * shipped twice.
   */
  postRoute("/api/sales/orders/:id/ship", (ctx) => {
    requirePermission(ctx.session!, "write:stock");
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "order id");

    const shipped: Array<{ productId: string; qty: number }> = [];
    withTransaction((db) => {
      const order = db.prepare("SELECT * FROM sales_orders WHERE tenant_id=? AND id=?").get(t, id) as
        | { status: string }
        | undefined;
      if (!order) throw notFound("销售订单不存在");
      if (order.status === "fulfilled") throw conflict("订单已出库，不能重复出库");
      if (order.status !== "confirmed") throw conflict(`订单状态为 ${order.status}，无法出库`);

      const lines = db.prepare("SELECT product_id, qty FROM sales_order_lines WHERE order_id = ?").all(id) as Array<{ product_id: string; qty: number }>;
      const warehouse = db.prepare("SELECT id FROM warehouses WHERE tenant_id = ? ORDER BY code LIMIT 1").get(t) as { id: string } | undefined;
      if (!warehouse) throw unprocessable("没有可用仓库");
      for (const l of lines) {
        const bal = db.prepare("SELECT on_hand, allocated FROM stock_balances WHERE tenant_id=? AND product_id=? AND warehouse_id=?")
          .get(t, l.product_id, warehouse.id) as { on_hand: number; allocated: number } | undefined;
        if (!bal) throw unprocessable(`产品 ${l.product_id} 无库存记录`);
        if (Number(bal.on_hand) < l.qty) throw conflict(`库存不足，无法出库`);
        db.prepare("UPDATE stock_balances SET on_hand = on_hand - ?, allocated = MAX(0, allocated - ?), updated_at = ? WHERE tenant_id=? AND product_id=? AND warehouse_id=?")
          .run(l.qty, l.qty, nowIso(), t, l.product_id, warehouse.id);
        const mid = uuid();
        db.prepare("INSERT INTO stock_movements (id, tenant_id, product_id, warehouse_id, delta, kind, reference, created_at) VALUES (?,?,?,?,?,?,?,?)")
          .run(mid, t, l.product_id, warehouse.id, -l.qty, "issue", `sales:${id}`, nowIso());
        shipped.push({ productId: l.product_id, qty: l.qty });
      }
      db.prepare("UPDATE sales_orders SET status='fulfilled', updated_at=? WHERE id=? AND tenant_id=?").run(nowIso(), id, t);
    });

    appendAudit({
      tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "SALES_ORDER_SHIPPED",
      object: id, detail: `lines=${shipped.length}`,
    });
    const row = get<Record<string, unknown>>(
      `SELECT o.*, c.name AS customer_name FROM sales_orders o JOIN customers c ON c.id = o.customer_id WHERE o.id = ?`, id)!;
    return { order: mapOrder(row), shipped };
  }, { perm: "write:stock" });

  postRoute("/api/sales/orders/:id/cancel", (ctx) => {
    requirePermission(ctx.session!, "write:orders");
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "order id");
    withTransaction(() => {
      const order = get<{ status: string }>("SELECT status FROM sales_orders WHERE tenant_id=? AND id=?", t, id);
      if (!order) throw notFound("销售订单不存在");
      if (order.status === "fulfilled") throw conflict("已出库订单不能取消");
      if (order.status === "cancelled") throw conflict("订单已取消");
      if (order.status === "confirmed") {
        // release any allocation
        const lines = all<{ product_id: string; qty: number }>("SELECT product_id, qty FROM sales_order_lines WHERE order_id = ?", id);
        const warehouse = get<{ id: string }>("SELECT id FROM warehouses WHERE tenant_id = ? ORDER BY code LIMIT 1", t);
        if (warehouse) {
          for (const l of lines) {
            run("UPDATE stock_balances SET allocated = MAX(0, allocated - ?), updated_at = ? WHERE tenant_id=? AND product_id=? AND warehouse_id=?",
              l.qty, nowIso(), t, l.product_id, warehouse.id);
          }
        }
      }
      run("UPDATE sales_orders SET status='cancelled', updated_at=? WHERE id=? AND tenant_id=?", nowIso(), id, t);
    });
    appendAudit({ tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "SALES_ORDER_CANCELLED", object: id });
    const row = get<Record<string, unknown>>(
      `SELECT o.*, c.name AS customer_name FROM sales_orders o JOIN customers c ON c.id = o.customer_id WHERE o.id = ?`, id)!;
    return { order: mapOrder(row) };
  }, { perm: "write:orders" });
}

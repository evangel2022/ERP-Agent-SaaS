/** Purchase orders — creation, submission, receipt into stock. */
import { getRoute, postRoute } from "../http.js";
import { all, get, run, withTransaction } from "../db/client.js";
import { notFound, conflict, badRequest } from "../lib/errors.js";
import { requirePermission } from "../lib/auth.js";
import { appendAudit } from "../lib/audit.js";
import { asObject, str, int, num, arrayOf, requireId } from "../lib/validate.js";
import { nowIso, toCents, toYuan, uuid } from "../lib/util.js";

const mapPO = (r: Record<string, unknown>) => ({
  id: r.id, number: r.number, supplierId: r.supplier_id, supplierName: r.supplier_name,
  status: r.status, currency: r.currency, total: toYuan(Number(r.total_cents ?? 0)),
  owner: r.owner, orderDate: r.order_date, arrivalDate: r.arrival_date,
  note: r.note, createdAt: r.created_at, updatedAt: r.updated_at,
});

export function registerPurchasingRoutes(): void {
  getRoute("/api/purchasing/orders", (ctx) => {
    const t = ctx.session!.tenantId;
    const q = (ctx.query.get("q") ?? "").toLowerCase();
    const rows = all<Record<string, unknown>>(
      `SELECT o.*, s.name AS supplier_name
       FROM purchase_orders o JOIN suppliers s ON s.id = o.supplier_id
       WHERE o.tenant_id = ? ORDER BY o.order_date DESC, o.created_at DESC`, t);
    const orders = rows.map(mapPO).filter((o) =>
      !q || `${o.number} ${o.supplierName ?? ""} ${o.note ?? ""}`.toLowerCase().includes(q));
    const counts = rows.reduce<Record<string, number>>((acc, r) => {
      acc[String(r.status)] = (acc[String(r.status)] ?? 0) + 1;
      return acc;
    }, {});
    return { orders, counts };
  }, { perm: "read:all" });

  getRoute("/api/purchasing/orders/:id", (ctx) => {
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "purchase order id");
    const row = get<Record<string, unknown>>(
      `SELECT o.*, s.name AS supplier_name FROM purchase_orders o JOIN suppliers s ON s.id = o.supplier_id
       WHERE o.tenant_id = ? AND o.id = ?`, t, id);
    if (!row) throw notFound("采购订单不存在");
    const lines = all<Record<string, unknown>>(
      `SELECT l.*, p.sku, p.name AS product_name FROM purchase_order_lines l JOIN products p ON p.id = l.product_id WHERE l.order_id = ?`, id);
    return {
      order: {
        ...mapPO(row),
        lines: lines.map((l) => ({
          id: l.id, productId: l.product_id, sku: l.sku, productName: l.product_name,
          qty: l.qty, unitPrice: toYuan(Number(l.unit_price_cents)), amount: toYuan(Number(l.amount_cents)),
        })),
      },
    };
  }, { perm: "read:all" });

  postRoute("/api/purchasing/orders", (ctx) => {
    requirePermission(ctx.session!, "write:orders");
    const t = ctx.session!.tenantId;
    const body = asObject(ctx.body);
    const supplierId = requireId(str(body, "supplierId"), "supplierId");
    if (!get("SELECT 1 FROM suppliers WHERE tenant_id=? AND id=?", t, supplierId)) throw notFound("供应商不存在");
    const rawLines = arrayOf<Record<string, unknown>>(body.lines, "lines");
    if (rawLines.length === 0) throw badRequest("采购订单至少需要一行明细");

    const lines: Array<{ productId: string; qty: number; unitPriceCents: number }> = [];
    for (const l of rawLines) {
      const productId = requireId(str(l, "productId"), "productId");
      const prod = get<{ id: string; cost_cents: number; price_cents: number }>(
        "SELECT id, cost_cents, price_cents FROM products WHERE tenant_id=? AND id=?", t, productId);
      if (!prod) throw notFound(`产品不存在: ${productId}`);
      const qty = int(l, "qty", { min: 1, max: 1_000_000 });
      const unit = l.unitPrice !== undefined ? toCents(num(l, "unitPrice", { min: 0 })) : Number(prod.cost_cents || prod.price_cents);
      lines.push({ productId, qty, unitPriceCents: unit });
    }
    const totalCents = lines.reduce((a, l) => a + l.qty * l.unitPriceCents, 0);

    let orderId = "";
    withTransaction(() => {
      orderId = uuid();
      const count = (get<{ n: number }>("SELECT COUNT(*) AS n FROM purchase_orders WHERE tenant_id = ?", t)?.n) ?? 0;
      const number = `PO-${new Date().getUTCFullYear()}-${String(count + 1).padStart(4, "0")}`;
      const now = nowIso();
      run(
        `INSERT INTO purchase_orders (id, tenant_id, number, supplier_id, status, currency, total_cents, owner, order_date, arrival_date, note, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        orderId, t, number, supplierId, "draft", "CNY", totalCents,
        str(body, "owner", { optional: true }) || ctx.session!.name,
        nowIso().slice(0, 10), str(body, "arrivalDate", { optional: true }) || null,
        str(body, "note", { optional: true }), now, now,
      );
      for (const l of lines) {
        run("INSERT INTO purchase_order_lines (id, order_id, product_id, qty, unit_price_cents, amount_cents) VALUES (?,?,?,?,?,?)",
          uuid(), orderId, l.productId, l.qty, l.unitPriceCents, l.qty * l.unitPriceCents);
      }
    });
    const created = get<Record<string, unknown>>(
      `SELECT o.*, s.name AS supplier_name FROM purchase_orders o JOIN suppliers s ON s.id = o.supplier_id WHERE o.id = ?`, orderId)!;
    appendAudit({ tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "PURCHASE_ORDER_CREATED", object: orderId, detail: String(created.number) });
    return { order: mapPO(created) };
  }, { perm: "write:orders" });

  postRoute("/api/purchasing/orders/:id/receive", (ctx) => {
    requirePermission(ctx.session!, "write:stock");
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "purchase order id");
    const received: Array<{ productId: string; qty: number }> = [];
    withTransaction(() => {
      const order = get<{ status: string }>("SELECT status FROM purchase_orders WHERE tenant_id=? AND id=?", t, id);
      if (!order) throw notFound("采购订单不存在");
      if (order.status === "received") throw conflict("采购订单已收货");
      if (order.status !== "submitted") throw conflict(`采购订单状态为 ${order.status}，需先提交`);
      const lines = all<{ product_id: string; qty: number }>("SELECT product_id, qty FROM purchase_order_lines WHERE order_id = ?", id);
      const warehouse = get<{ id: string }>("SELECT id FROM warehouses WHERE tenant_id = ? ORDER BY code LIMIT 1", t);
      if (!warehouse) throw conflict("没有可用仓库");
      const now = nowIso();
      for (const l of lines) {
        const bal = get<{ on_hand: number }>("SELECT on_hand FROM stock_balances WHERE tenant_id=? AND product_id=? AND warehouse_id=?", t, l.product_id, warehouse.id);
        if (!bal) {
          run("INSERT INTO stock_balances (product_id, warehouse_id, tenant_id, on_hand, allocated, reorder_point, updated_at) VALUES (?,?,?,?,0,10,?)",
            l.product_id, warehouse.id, t, l.qty, now);
        } else {
          run("UPDATE stock_balances SET on_hand = on_hand + ?, updated_at = ? WHERE tenant_id=? AND product_id=? AND warehouse_id=?",
            l.qty, now, t, l.product_id, warehouse.id);
        }
        run("INSERT INTO stock_movements (id, tenant_id, product_id, warehouse_id, delta, kind, reference, created_at) VALUES (?,?,?,?,?,?,?,?)",
          uuid(), t, l.product_id, warehouse.id, l.qty, "receipt", `purchase:${id}`, now);
        received.push({ productId: l.product_id, qty: l.qty });
      }
      run("UPDATE purchase_orders SET status='received', updated_at=? WHERE id=? AND tenant_id=?", now, id, t);
    });
    appendAudit({ tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "PURCHASE_ORDER_RECEIVED", object: id, detail: `lines=${received.length}` });
    const row = get<Record<string, unknown>>(
      `SELECT o.*, s.name AS supplier_name FROM purchase_orders o JOIN suppliers s ON s.id = o.supplier_id WHERE o.id = ?`, id)!;
    return { order: mapPO(row), received };
  }, { perm: "write:stock" });
}

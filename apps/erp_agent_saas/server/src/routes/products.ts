/** Products + warehouses. */
import { getRoute, postRoute, patchRoute } from "../http.js";
import { all, get, run } from "../db/client.js";
import { notFound, conflict } from "../lib/errors.js";
import { requirePermission } from "../lib/auth.js";
import { appendAudit } from "../lib/audit.js";
import { asObject, str, num, oneOf, requireId } from "../lib/validate.js";
import { nowIso, toCents, toYuan, uuid } from "../lib/util.js";

interface ProductDto {
  id: string; sku: string; name: string; category: string | null; unit: string;
  price: number; cost: number; status: string;
}
const mapProduct = (r: Record<string, unknown>): ProductDto => ({
  id: String(r.id), sku: String(r.sku), name: String(r.name),
  category: (r.category as string | null) ?? null, unit: String(r.unit),
  price: toYuan(Number(r.price_cents ?? 0)),
  cost: toYuan(Number(r.cost_cents ?? 0)),
  status: String(r.status),
});

export function registerProductRoutes(): void {
  getRoute("/api/products", (ctx) => {
    const t = ctx.session!.tenantId;
    const q = (ctx.query.get("q") ?? "").toLowerCase();
    const rows = all<Record<string, unknown>>("SELECT * FROM products WHERE tenant_id = ? ORDER BY sku", t)
      .map(mapProduct)
      .filter((p) => !q || `${p.sku} ${p.name} ${p.category ?? ""}`.toLowerCase().includes(q));
    return { products: rows };
  }, { perm: "read:all" });

  getRoute("/api/products/:id", (ctx) => {
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "product id");
    const row = get<Record<string, unknown>>("SELECT * FROM products WHERE tenant_id = ? AND id = ?", t, id);
    if (!row) throw notFound("产品不存在");
    const stock = all<Record<string, unknown>>(
      `SELECT sb.warehouse_id, sb.on_hand, sb.allocated, sb.reorder_point, w.name AS warehouse_name, w.code AS warehouse_code
       FROM stock_balances sb JOIN warehouses w ON w.id = sb.warehouse_id
       WHERE sb.tenant_id = ? AND sb.product_id = ?`, t, id);
    return {
      product: mapProduct(row),
      stock: stock.map((s) => ({
        warehouseId: s.warehouse_id, warehouse: s.warehouse_name, warehouseCode: s.warehouse_code,
        onHand: s.on_hand, allocated: s.allocated, reorderPoint: s.reorder_point,
        available: Number(s.on_hand) - Number(s.allocated),
      })),
    };
  }, { perm: "read:all" });

  postRoute("/api/products", (ctx) => {
    requirePermission(ctx.session!, "write:products");
    const body = asObject(ctx.body);
    const t = ctx.session!.tenantId;
    const sku = str(body, "sku", { max: 40 });
    const name = str(body, "name", { max: 160 });
    if (get("SELECT 1 FROM products WHERE tenant_id = ? AND sku = ?", t, sku)) throw conflict(`SKU ${sku} 已存在`);
    const id = uuid();
    run(
      `INSERT INTO products (id, tenant_id, sku, name, category, unit, price_cents, cost_cents, status, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      id, t, sku, name, str(body, "category", { optional: true }),
      str(body, "unit", { optional: true }) || "pcs",
      toCents(num(body, "price", { min: 0 })),
      toCents(num(body, "cost", { optional: true, min: 0 })),
      oneOf(body, "status", ["active", "inactive"] as const, { optional: true }) || "active",
      nowIso(),
    );
    appendAudit({ tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "PRODUCT_CREATED", object: id, detail: `${sku} ${name}` });
    return { product: mapProduct(get<Record<string, unknown>>("SELECT * FROM products WHERE id = ?", id)!) };
  }, { perm: "write:products" });

  patchRoute("/api/products/:id", (ctx) => {
    requirePermission(ctx.session!, "write:products");
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "product id");
    const existing = get<Record<string, unknown>>("SELECT * FROM products WHERE tenant_id = ? AND id = ?", t, id);
    if (!existing) throw notFound("产品不存在");
    const body = asObject(ctx.body);
    run(
      "UPDATE products SET name=?, category=?, unit=?, price_cents=?, cost_cents=?, status=? WHERE id=? AND tenant_id=?",
      body.name !== undefined ? str(body, "name", { max: 160 }) : String(existing.name),
      body.category !== undefined ? str(body, "category", { optional: true }) : (existing.category as string | null),
      body.unit !== undefined ? str(body, "unit", { optional: true }) : String(existing.unit),
      body.price !== undefined ? toCents(num(body, "price", { min: 0 })) : Number(existing.price_cents),
      body.cost !== undefined ? toCents(num(body, "cost", { min: 0 })) : Number(existing.cost_cents),
      body.status !== undefined ? oneOf(body, "status", ["active", "inactive"] as const) : String(existing.status),
      id, t,
    );
    appendAudit({ tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "PRODUCT_UPDATED", object: id, detail: String(body.name ?? existing.name) });
    return { product: mapProduct(get<Record<string, unknown>>("SELECT * FROM products WHERE id = ?", id)!) };
  }, { perm: "write:products" });

  // ---- warehouses ----

  getRoute("/api/warehouses", (ctx) => {
    const t = ctx.session!.tenantId;
    const rows = all<Record<string, unknown>>("SELECT * FROM warehouses WHERE tenant_id = ? ORDER BY code", t);
    const out = rows.map((w) => {
      const agg = get<{ on_hand: number; skus: number }>(
        "SELECT COALESCE(SUM(on_hand),0) AS on_hand, COUNT(*) AS skus FROM stock_balances WHERE tenant_id = ? AND warehouse_id = ?", t, String(w.id));
      return { id: w.id, code: w.code, name: w.name, onHand: agg?.on_hand ?? 0, skus: agg?.skus ?? 0 };
    });
    return { warehouses: out };
  }, { perm: "read:all" });

  postRoute("/api/warehouses", (ctx) => {
    requirePermission(ctx.session!, "write:products");
    const body = asObject(ctx.body);
    const t = ctx.session!.tenantId;
    const code = str(body, "code", { max: 40 });
    const name = str(body, "name", { max: 120 });
    if (get("SELECT 1 FROM warehouses WHERE tenant_id = ? AND code = ?", t, code)) throw conflict(`仓库编号 ${code} 已存在`);
    const id = uuid();
    run("INSERT INTO warehouses (id, tenant_id, code, name) VALUES (?,?,?,?)", id, t, code, name);
    appendAudit({ tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "WAREHOUSE_CREATED", object: id, detail: `${code} ${name}` });
    return { warehouse: { id, code, name } };
  }, { perm: "write:products" });
}



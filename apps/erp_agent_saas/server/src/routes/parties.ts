/** Customers & suppliers. */
import { getRoute, postRoute, patchRoute } from "../http.js";
import { all, get, run, withTransaction } from "../db/client.js";
import { notFound, conflict } from "../lib/errors.js";
import { requirePermission } from "../lib/auth.js";
import { appendAudit } from "../lib/audit.js";
import { asObject, str, num, oneOf, requireId } from "../lib/validate.js";
import { nowIso, toCents, toYuan, uuid } from "../lib/util.js";

interface CustomerDto {
  id: string; code: string; name: string; industry: string | null;
  owner: string | null; phone: string | null; email: string | null; city: string | null;
  creditLimit: number; status: string; createdAt: string;
}
interface SupplierDto {
  id: string; code: string; name: string; category: string | null;
  contact: string | null; onTimeRate: number; qualityRate: number;
  leadDays: number; status: string; createdAt: string;
}

const mapCustomer = (r: Record<string, unknown>): CustomerDto => ({
  id: String(r.id), code: String(r.code), name: String(r.name),
  industry: (r.industry as string | null) ?? null,
  owner: (r.owner as string | null) ?? null,
  phone: (r.phone as string | null) ?? null,
  email: (r.email as string | null) ?? null,
  city: (r.city as string | null) ?? null,
  creditLimit: toYuan(Number(r.credit_limit_cents ?? 0)),
  status: String(r.status), createdAt: String(r.created_at),
});

const mapSupplier = (r: Record<string, unknown>): SupplierDto => ({
  id: String(r.id), code: String(r.code), name: String(r.name),
  category: (r.category as string | null) ?? null,
  contact: (r.contact as string | null) ?? null,
  onTimeRate: Number(r.on_time_rate ?? 0), qualityRate: Number(r.quality_rate ?? 0),
  leadDays: Number(r.lead_days ?? 0), status: String(r.status), createdAt: String(r.created_at),
});

export function registerPartyRoutes(): void {
  getRoute("/api/parties", (ctx) => {
    const q = ctx.query.get("q")?.toLowerCase() ?? "";
    const kind = ctx.query.get("kind") ?? "";
    const t = ctx.session!.tenantId;
    const customers = all<Record<string, unknown>>(
      "SELECT * FROM customers WHERE tenant_id = ? ORDER BY name", t,
    ).map(mapCustomer);
    const suppliers = all<Record<string, unknown>>(
      "SELECT * FROM suppliers WHERE tenant_id = ? ORDER BY name", t,
    ).map(mapSupplier);
    type Mixed = (CustomerDto & { kind: "customer" }) | (SupplierDto & { kind: "supplier" });
    const out: Mixed[] = [
      ...customers.map((c) => ({ ...c, kind: "customer" as const })),
      ...suppliers.map((s) => ({ ...s, kind: "supplier" as const })),
    ].filter((p) => {
      if (kind && p.kind !== kind) return false;
      const hay = p.kind === "customer"
        ? `${p.code} ${p.name} ${p.industry ?? ""}`
        : `${p.code} ${p.name} ${p.category ?? ""}`;
      if (q && !hay.toLowerCase().includes(q)) return false;
      return true;
    });
    return { parties: out, counts: { customers: customers.length, suppliers: suppliers.length } };
  }, { perm: "read:all" });

  getRoute("/api/customers", (ctx) => {
    const t = ctx.session!.tenantId;
    const rows = all<Record<string, unknown>>(
      "SELECT * FROM customers WHERE tenant_id = ? ORDER BY name", t,
    ).map(mapCustomer).map((c) => ({
      ...c,
      openOrders: (get<{ n: number }>("SELECT COUNT(*) AS n FROM sales_orders WHERE tenant_id = ? AND customer_id = ? AND status NOT IN ('cancelled','fulfilled','invoiced')", t, c.id)?.n) ?? 0,
      outstanding: toYuan((get<{ s: number }>("SELECT COALESCE(SUM(amount_cents - paid_cents),0) AS s FROM invoices WHERE tenant_id = ? AND customer_id = ? AND status != 'paid'", t, c.id)?.s) ?? 0),
    }));
    return { customers: rows };
  }, { perm: "read:all" });

  getRoute("/api/customers/:id", (ctx) => {
    const id = requireId(ctx.params.id, "customer id");
    const t = ctx.session!.tenantId;
    const row = get<Record<string, unknown>>("SELECT * FROM customers WHERE tenant_id = ? AND id = ?", t, id);
    if (!row) throw notFound("客户不存在");
    const orders = all<Record<string, unknown>>(
      "SELECT id, number, status, total_cents, order_date FROM sales_orders WHERE tenant_id = ? AND customer_id = ? ORDER BY order_date DESC LIMIT 20",
      t, id,
    ).map((o) => ({ id: o.id, number: o.number, status: o.status, total: toYuan(Number(o.total_cents)), orderDate: o.order_date }));
    const invoices = all<Record<string, unknown>>(
      "SELECT id, number, amount_cents, due_date, status FROM invoices WHERE tenant_id = ? AND customer_id = ? ORDER BY due_date DESC LIMIT 20",
      t, id,
    ).map((i) => ({ id: i.id, number: i.number, amount: toYuan(Number(i.amount_cents)), dueDate: i.due_date, status: i.status }));
    return { customer: mapCustomer(row), orders, invoices };
  }, { perm: "read:all" });

  postRoute("/api/customers", (ctx) => {
    requirePermission(ctx.session!, "write:parties");
    const body = asObject(ctx.body);
    const t = ctx.session!.tenantId;
    const code = str(body, "code", { max: 40 });
    const name = str(body, "name", { max: 120 });
    if (get("SELECT 1 FROM customers WHERE tenant_id = ? AND code = ?", t, code)) {
      throw conflict(`客户编号 ${code} 已存在`);
    }
    const id = uuid();
    run(
      `INSERT INTO customers (id, tenant_id, code, name, industry, owner, phone, email, city, credit_limit_cents, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, t, code, name,
      str(body, "industry", { optional: true }),
      str(body, "owner", { optional: true }) || ctx.session!.name,
      str(body, "phone", { optional: true }),
      str(body, "email", { optional: true }),
      str(body, "city", { optional: true }),
      toCents(num(body, "creditLimit", { optional: true, min: 0 })),
      oneOf(body, "status", ["active", "at-risk", "inactive"] as const, { optional: true }) || "active",
      nowIso(),
    );
    const created = get<Record<string, unknown>>("SELECT * FROM customers WHERE id = ?", id)!;
    appendAudit({ tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "CUSTOMER_CREATED", object: id, detail: `${code} ${name}` });
    return { customer: mapCustomer(created) };
  }, { perm: "write:parties" });

  patchRoute("/api/customers/:id", (ctx) => {
    requirePermission(ctx.session!, "write:parties");
    const id = requireId(ctx.params.id, "customer id");
    const t = ctx.session!.tenantId;
    const existing = get<Record<string, unknown>>("SELECT * FROM customers WHERE tenant_id = ? AND id = ?", t, id);
    if (!existing) throw notFound("客户不存在");
    const body = asObject(ctx.body);
    const next = {
      name: body.name !== undefined ? str(body, "name", { max: 120 }) : existing.name,
      industry: body.industry !== undefined ? str(body, "industry", { optional: true }) : existing.industry,
      owner: body.owner !== undefined ? str(body, "owner", { optional: true }) : existing.owner,
      phone: body.phone !== undefined ? str(body, "phone", { optional: true }) : existing.phone,
      email: body.email !== undefined ? str(body, "email", { optional: true }) : existing.email,
      city: body.city !== undefined ? str(body, "city", { optional: true }) : existing.city,
      credit_limit_cents: body.creditLimit !== undefined ? toCents(num(body, "creditLimit", { min: 0 })) : existing.credit_limit_cents,
      status: body.status !== undefined ? oneOf(body, "status", ["active", "at-risk", "inactive"] as const) : existing.status,
    };
    run(
      "UPDATE customers SET name=?, industry=?, owner=?, phone=?, email=?, city=?, credit_limit_cents=?, status=? WHERE id=? AND tenant_id=?",
      String(next.name), (next.industry as string | null) ?? null, (next.owner as string | null) ?? null, (next.phone as string | null) ?? null, (next.email as string | null) ?? null, (next.city as string | null) ?? null, Number(next.credit_limit_cents), String(next.status), id, t,
    );
    appendAudit({ tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "CUSTOMER_UPDATED", object: id, detail: String(next.name) });
    const updated = get<Record<string, unknown>>("SELECT * FROM customers WHERE id = ?", id)!;
    return { customer: mapCustomer(updated) };
  }, { perm: "write:parties" });

  // ---- suppliers ----

  getRoute("/api/suppliers", (ctx) => {
    const t = ctx.session!.tenantId;
    const rows = all<Record<string, unknown>>("SELECT * FROM suppliers WHERE tenant_id = ? ORDER BY name", t).map(mapSupplier);
    return { suppliers: rows };
  }, { perm: "read:all" });

  postRoute("/api/suppliers", (ctx) => {
    requirePermission(ctx.session!, "write:parties");
    const body = asObject(ctx.body);
    const t = ctx.session!.tenantId;
    const code = str(body, "code", { max: 40 });
    const name = str(body, "name", { max: 120 });
    if (get("SELECT 1 FROM suppliers WHERE tenant_id = ? AND code = ?", t, code)) throw conflict(`供应商编号 ${code} 已存在`);
    const id = uuid();
    run(
      "INSERT INTO suppliers (id, tenant_id, code, name, category, contact, on_time_rate, quality_rate, lead_days, status, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      id, t, code, name, str(body, "category", { optional: true }), str(body, "contact", { optional: true }),
      num(body, "onTimeRate", { optional: true, min: 0, max: 100 }) || 100,
      num(body, "qualityRate", { optional: true, min: 0, max: 100 }) || 100,
      num(body, "leadDays", { optional: true, min: 0 }) || 7,
      oneOf(body, "status", ["active", "watch", "blocked"] as const, { optional: true }) || "active",
      nowIso(),
    );
    appendAudit({ tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "SUPPLIER_CREATED", object: id, detail: `${code} ${name}` });
    return { supplier: mapSupplier(get<Record<string, unknown>>("SELECT * FROM suppliers WHERE id = ?", id)!) };
  }, { perm: "write:parties" });
}



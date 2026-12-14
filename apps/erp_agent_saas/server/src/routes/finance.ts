/** Finance — invoices (AR), expenses, and derived finance summary. */
import { getRoute, postRoute } from "../http.js";
import { all, get, run } from "../db/client.js";
import { notFound } from "../lib/errors.js";
import { requirePermission } from "../lib/auth.js";
import { appendAudit } from "../lib/audit.js";
import { asObject, str, num, arrayOf, requireId, oneOf } from "../lib/validate.js";
import { nowIso, toCents, toYuan, uuid, dateOffset, daysBetween } from "../lib/util.js";

interface InvoiceDto {
  id: string; number: string; customerId: string; customerName: string;
  amount: number; paid: number; outstanding: number; dueDate: string;
  status: string; reference: unknown; createdAt: string;
}

const mapInvoice = (r: Record<string, unknown>): InvoiceDto => ({
  id: String(r.id), number: String(r.number), customerId: String(r.customer_id), customerName: String(r.customer_name),
  amount: toYuan(Number(r.amount_cents ?? 0)),
  paid: toYuan(Number(r.paid_cents ?? 0)),
  outstanding: toYuan(Number(r.amount_cents ?? 0) - Number(r.paid_cents ?? 0)),
  dueDate: String(r.due_date), status: String(r.status), reference: r.reference, createdAt: String(r.created_at),
});

export function registerFinanceRoutes(): void {
  getRoute("/api/finance", (ctx) => {
    const t = ctx.session!.tenantId;
    const invoices = all<Record<string, unknown>>(
      `SELECT i.*, c.name AS customer_name FROM invoices i JOIN customers c ON c.id = i.customer_id
       WHERE i.tenant_id = ? ORDER BY i.due_date ASC`, t).map(mapInvoice);
    const expenses = all<Record<string, unknown>>(
      "SELECT * FROM expenses WHERE tenant_id = ? ORDER BY occurred_on DESC", t).map((e) => ({
        id: e.id, category: e.category, amount: toYuan(Number(e.amount_cents ?? 0)),
        note: e.note, occurredOn: e.occurred_on, createdAt: e.created_at,
      }));

    const today = nowIso().slice(0, 10);
    const pendingAp = all<{ total_cents: number }>(
      "SELECT COALESCE(SUM(total_cents),0) AS total_cents FROM purchase_orders WHERE tenant_id = ? AND status IN ('submitted','draft')", t);
    const arOpen = invoices.filter((i) => i.status !== "paid");
    const overdue = arOpen.filter((i) => i.dueDate < today);
    const buckets = [
      { label: "未到期", amount: arOpen.filter((i) => i.dueDate >= today).reduce((a, i) => a + i.outstanding, 0) },
      { label: "1-30 天", amount: overdue.filter((i) => daysBetween(i.dueDate, today) <= 30).reduce((a, i) => a + i.outstanding, 0) },
      { label: "31-60 天", amount: overdue.filter((i) => daysBetween(i.dueDate, today) > 30 && daysBetween(i.dueDate, today) <= 60).reduce((a, i) => a + i.outstanding, 0) },
      { label: "60 天以上", amount: overdue.filter((i) => daysBetween(i.dueDate, today) > 60).reduce((a, i) => a + i.outstanding, 0) },
    ];
    const expenseByCategory = expenses.reduce<Record<string, number>>((acc, e) => {
      acc[String(e.category)] = (acc[String(e.category)] ?? 0) + e.amount;
      return acc;
    }, {});

    return {
      invoices,
      expenses,
      aging: buckets,
      arTotal: arOpen.reduce((a, i) => a + i.outstanding, 0),
      overdueTotal: overdue.reduce((a, i) => a + i.outstanding, 0),
      overdueCount: overdue.length,
      apTotal: toYuan(pendingAp[0]?.total_cents ?? 0),
      expenseTotal: expenses.reduce((a, e) => a + e.amount, 0),
      expenseByCategory: Object.entries(expenseByCategory).map(([category, amount]) => ({ category, amount: Number(amount) })),
    };
  }, { perm: "read:all" });

  postRoute("/api/invoices", (ctx) => {
    requirePermission(ctx.session!, "write:invoices");
    const t = ctx.session!.tenantId;
    const body = asObject(ctx.body);
    const customerId = requireId(str(body, "customerId"), "customerId");
    if (!get("SELECT 1 FROM customers WHERE tenant_id=? AND id=?", t, customerId)) throw notFound("客户不存在");
    const amountCents = toCents(num(body, "amount", { min: 0.01 }));
    const count = (get<{ n: number }>("SELECT COUNT(*) AS n FROM invoices WHERE tenant_id = ?", t)?.n) ?? 0;
    const number = str(body, "number", { optional: true }) || `INV-${new Date().getUTCFullYear()}-${String(count + 1).padStart(4, "0")}`;
    const id = uuid();
    const dueDate = str(body, "dueDate", { optional: true }) || dateOffset(30);
    run(
      `INSERT INTO invoices (id, tenant_id, number, customer_id, amount_cents, paid_cents, due_date, status, reference, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      id, t, number, customerId, amountCents, 0, dueDate, "open", str(body, "reference", { optional: true }), nowIso(),
    );
    const created = get<Record<string, unknown>>(
      `SELECT i.*, c.name AS customer_name FROM invoices i JOIN customers c ON c.id = i.customer_id WHERE i.id = ?`, id)!;
    appendAudit({ tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "INVOICE_CREATED", object: id, detail: `${number} amount=${toYuan(amountCents)}` });
    return { invoice: mapInvoice(created) };
  }, { perm: "write:invoices" });

  postRoute("/api/invoices/:id/pay", (ctx) => {
    requirePermission(ctx.session!, "write:invoices");
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "invoice id");
    const body = asObject(ctx.body ?? {});
    const inv = get<{ amount_cents: number; paid_cents: number; status: string }>(
      "SELECT amount_cents, paid_cents, status FROM invoices WHERE tenant_id=? AND id=?", t, id);
    if (!inv) throw notFound("发票不存在");
    const payCents = body.amount !== undefined ? toCents(num(body, "amount", { min: 0.01 })) : inv.amount_cents - inv.paid_cents;
    const newPaid = Math.min(inv.amount_cents, inv.paid_cents + payCents);
    const status = newPaid >= inv.amount_cents ? "paid" : "partial";
    run("UPDATE invoices SET paid_cents = ?, status = ? WHERE id = ? AND tenant_id = ?", newPaid, status, id, t);
    appendAudit({ tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "INVOICE_PAYMENT_RECORDED", object: id, detail: `paid=${toYuan(newPaid)} status=${status}` });
    const row = get<Record<string, unknown>>(
      `SELECT i.*, c.name AS customer_name FROM invoices i JOIN customers c ON c.id = i.customer_id WHERE i.id = ?`, id)!;
    return { invoice: mapInvoice(row) };
  }, { perm: "write:invoices" });

  postRoute("/api/expenses", (ctx) => {
    requirePermission(ctx.session!, "write:invoices");
    const t = ctx.session!.tenantId;
    const body = asObject(ctx.body);
    const category = str(body, "category", { max: 60 });
    const amountCents = toCents(num(body, "amount", { min: 0.01 }));
    const id = uuid();
    run(
      "INSERT INTO expenses (id, tenant_id, category, amount_cents, note, occurred_on, created_at) VALUES (?,?,?,?,?,?,?)",
      id, t, category, amountCents, str(body, "note", { optional: true }),
      str(body, "occurredOn", { optional: true }) || nowIso().slice(0, 10), nowIso(),
    );
    appendAudit({ tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "EXPENSE_CREATED", object: id, detail: `${category} ${toYuan(amountCents)}` });
    const row = get<Record<string, unknown>>("SELECT * FROM expenses WHERE id = ?", id)!;
    return { expense: { id: row.id, category: row.category, amount: toYuan(Number(row.amount_cents)), note: row.note, occurredOn: row.occurred_on, createdAt: row.created_at } };
  }, { perm: "write:invoices" });
}



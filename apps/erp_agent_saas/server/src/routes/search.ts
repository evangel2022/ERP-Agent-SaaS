/**
 * Unified cross-module search (OSS 0.2.0).
 *
 *   GET /api/search?q=&limit=&page=
 *
 *   • tenant-scoped: every query filters by the session tenant
 *   • permission-scoped: HR records (employees) are only searched when the
 *     caller's role holds `read:hr` — a role without it never receives them,
 *     mirroring the HR page API gate
 *   • case-insensitive LIKE with `%` and `_` escaped (literal user input)
 *   • deterministic ordering: precedence by type, then title asc, then id
 *   • 1-based pagination, limit default 20 / max 50
 */
import { getRoute } from "../http.js";
import { all } from "../db/client.js";
import { badRequest } from "../lib/errors.js";
import { hasPermission } from "../lib/auth.js";
import { toYuan } from "../lib/util.js";

export interface SearchResult {
  type: string;
  id: string;
  title: string;
  subtitle: string;
  href: string;
}

/** Escape LIKE wildcards so `%` / `_` in user input match literally. */
export function escapeLike(q: string): string {
  return q.replace(/[\\%_]/g, (c) => "\\" + c);
}

interface TypeDef {
  type: string;
  /** UI hash route for this record type. */
  href: string;
  /** true when the caller may see this type (default: yes, `read:all` route gate). */
  allowed?: (role: Parameters<typeof hasPermission>[0]) => boolean;
  run: (tenantId: string, like: string) => SearchResult[];
}

function empAllowed(role: Parameters<typeof hasPermission>[0]): boolean {
  return hasPermission(role, "read:hr");
}

const TYPES: TypeDef[] = [
  {
    type: "customer",
    href: "#/parties",
    run: (t, like) => all<Record<string, unknown>>(
      `SELECT id, code, name FROM customers
       WHERE tenant_id = ? AND (name LIKE ? ESCAPE '\\' OR code LIKE ? ESCAPE '\\')`,
      t, like, like,
    ).map((r) => ({
      type: "customer", id: String(r.id), title: String(r.name),
      subtitle: `客户 · ${String(r.code)}`, href: "#/parties",
    })),
  },
  {
    type: "supplier",
    href: "#/parties",
    run: (t, like) => all<Record<string, unknown>>(
      `SELECT id, code, name FROM suppliers
       WHERE tenant_id = ? AND (name LIKE ? ESCAPE '\\' OR code LIKE ? ESCAPE '\\')`,
      t, like, like,
    ).map((r) => ({
      type: "supplier", id: String(r.id), title: String(r.name),
      subtitle: `供应商 · ${String(r.code)}`, href: "#/parties",
    })),
  },
  {
    type: "product",
    href: "#/products",
    run: (t, like) => all<Record<string, unknown>>(
      `SELECT id, sku, name, unit FROM products
       WHERE tenant_id = ? AND (name LIKE ? ESCAPE '\\' OR sku LIKE ? ESCAPE '\\')`,
      t, like, like,
    ).map((r) => ({
      type: "product", id: String(r.id), title: String(r.name),
      subtitle: `产品 · ${String(r.sku)}`, href: "#/products",
    })),
  },
  {
    type: "sales_order",
    href: "#/sales",
    run: (t, like) => all<Record<string, unknown>>(
      `SELECT o.id, o.number, o.note, o.status, c.name AS customer_name
       FROM sales_orders o LEFT JOIN customers c ON c.id = o.customer_id
       WHERE o.tenant_id = ? AND (o.number LIKE ? ESCAPE '\\' OR o.note LIKE ? ESCAPE '\\')`,
      t, like, like,
    ).map((r) => ({
      type: "sales_order", id: String(r.id), title: String(r.number),
      subtitle: `销售订单 · ${String(r.customer_name ?? "")} · ${String(r.status)}`,
      href: "#/sales",
    })),
  },
  {
    type: "purchase_order",
    href: "#/purchasing",
    run: (t, like) => all<Record<string, unknown>>(
      `SELECT o.id, o.number, o.status, s.name AS supplier_name
       FROM purchase_orders o LEFT JOIN suppliers s ON s.id = o.supplier_id
       WHERE o.tenant_id = ? AND o.number LIKE ? ESCAPE '\\'`,
      t, like,
    ).map((r) => ({
      type: "purchase_order", id: String(r.id), title: String(r.number),
      subtitle: `采购订单 · ${String(r.supplier_name ?? "")} · ${String(r.status)}`,
      href: "#/purchasing",
    })),
  },
  {
    type: "invoice",
    href: "#/finance",
    run: (t, like) => all<Record<string, unknown>>(
      `SELECT i.id, i.number, i.amount_cents, i.due_date, i.status, c.name AS customer_name
       FROM invoices i LEFT JOIN customers c ON c.id = i.customer_id
       WHERE i.tenant_id = ? AND i.number LIKE ? ESCAPE '\\'`,
      t, like,
    ).map((r) => ({
      type: "invoice", id: String(r.id), title: String(r.number),
      subtitle: `发票 · ${String(r.customer_name ?? "")} · ${String(r.status)} · ${toYuan(Number(r.amount_cents ?? 0))} 元`,
      href: "#/finance",
    })),
  },
  {
    type: "employee",
    href: "#/hr",
    allowed: empAllowed,
    run: (t, like) => all<Record<string, unknown>>(
      `SELECT e.id, e.name, e.employee_no, d.name AS department_name
       FROM employees e LEFT JOIN departments d ON d.id = e.department_id
       WHERE e.tenant_id = ? AND (e.name LIKE ? ESCAPE '\\' OR e.employee_no LIKE ? ESCAPE '\\')`,
      t, like, like,
    ).map((r) => ({
      type: "employee", id: String(r.id), title: String(r.name),
      subtitle: `员工 · ${String(r.employee_no)}${r.department_name ? " · " + String(r.department_name) : ""}`,
      href: "#/hr",
    })),
  },
  {
    type: "work_order",
    href: "#/production",
    run: (t, like) => all<Record<string, unknown>>(
      `SELECT w.id, w.number, w.status, p.name AS product_name
       FROM work_orders w LEFT JOIN products p ON p.id = w.product_id
       WHERE w.tenant_id = ? AND w.number LIKE ? ESCAPE '\\'`,
      t, like,
    ).map((r) => ({
      type: "work_order", id: String(r.id), title: String(r.number),
      subtitle: `工单 · ${String(r.product_name ?? "")} · ${String(r.status)}`,
      href: "#/production",
    })),
  },
];

const TYPE_ORDER = new Map(TYPES.map((d, i) => [d.type, i]));

export function registerSearchRoutes(): void {
  getRoute("/api/search", (ctx) => {
    const session = ctx.session!;
    const t = session.tenantId;

    const qRaw = ctx.query.get("q") ?? "";
    const q = qRaw.trim();
    if (!q) throw badRequest('Missing required query parameter "q"');
    if (q.length > 200) throw badRequest('Query parameter "q" is too long (max 200)');

    const limitRaw = Number(ctx.query.get("limit") ?? 20);
    const limit = Number.isFinite(limitRaw) ? Math.min(50, Math.max(1, Math.floor(limitRaw))) : 20;
    const pageRaw = Number(ctx.query.get("page") ?? 1);
    const page = Number.isFinite(pageRaw) ? Math.max(1, Math.floor(pageRaw)) : 1;

    // A session always reaches this route through `read:all` (the route perm);
    // the type-level gate below additionally enforces HR sensitivity.
    const like = `%${escapeLike(q)}%`;

    const results: SearchResult[] = [];
    for (const def of TYPES) {
      if (def.allowed && !def.allowed(session.role)) continue;
      results.push(...def.run(t, like));
    }

    results.sort((a, b) => {
      const ta = TYPE_ORDER.get(a.type) ?? 999;
      const tb = TYPE_ORDER.get(b.type) ?? 999;
      if (ta !== tb) return ta - tb;
      const byTitle = a.title.localeCompare(b.title, "zh-CN");
      if (byTitle !== 0) return byTitle;
      return a.id.localeCompare(b.id);
    });

    const total = results.length;
    const start = (page - 1) * limit;
    return {
      results: results.slice(start, start + limit),
      total,
      page,
      limit,
      q,
      types: [...new Set(results.map((r) => r.type))],
    };
  }, { perm: "read:all" });
}

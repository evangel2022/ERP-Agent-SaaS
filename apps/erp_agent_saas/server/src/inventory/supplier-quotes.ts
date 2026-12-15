/**
 * OSS 0.3.2 (P3) — Supplier quote data foundation (minimal viable).
 *
 * A supplier quote is a tenant-scoped record of a supplier's offer for a
 * product: unit price, currency, validity window, source. Quotes are never
 * fabricated: a missing/expired quote is reported as "待询价".
 *
 * No external supplier system is contacted; no inquiries are sent; no payments.
 */
import { all, get, run } from "../db/client.js";
import { badRequest, notFound } from "../lib/errors.js";
import { appendAudit } from "../lib/audit.js";
import { nowIso, uuid } from "../lib/util.js";

export interface QuoteRow {
  id: string;
  tenantId: string;
  supplierId: string;
  supplierName?: string;
  productId: string;
  sku?: string;
  productName?: string;
  unitPriceCents: number;
  currency: string;
  validFrom: string | null;
  validUntil: string | null;
  source: string;
  note: string | null;
  requestedBy: string | null;
  createdAt: string;
  updatedAt: string;
  /** Valid on the given date (default today). */
  valid?: boolean;
  status?: "valid" | "expired" | "not_yet_valid";
}

function todayIso(): string {
  return nowIso().slice(0, 10);
}

export function isQuoteValid(q: Pick<QuoteRow, "validFrom" | "validUntil">, onDate = todayIso()): boolean {
  const d = onDate;
  if (q.validFrom && q.validFrom > d) return false;
  if (q.validUntil && q.validUntil < d) return false;
  return true;
}

function quoteStatus(q: Pick<QuoteRow, "validFrom" | "validUntil">, onDate = todayIso()): "valid" | "expired" | "not_yet_valid" {
  if (q.validUntil && q.validUntil < onDate) return "expired";
  if (q.validFrom && q.validFrom > onDate) return "not_yet_valid";
  return "valid";
}

function mapQuote(r: Record<string, unknown>, onDate = todayIso()): QuoteRow {
  const validUntil = (r.valid_until as string | null) ?? null;
  const validFrom = (r.valid_from as string | null) ?? null;
  const base: QuoteRow = {
    id: String(r.id), tenantId: String(r.tenant_id), supplierId: String(r.supplier_id),
    supplierName: r.supplier_name as string | undefined,
    productId: String(r.product_id), sku: r.sku as string | undefined, productName: r.product_name as string | undefined,
    unitPriceCents: Number(r.unit_price_cents ?? 0), currency: String(r.currency ?? "CNY"),
    validFrom, validUntil, source: String(r.source ?? "manual"),
    note: (r.note as string | null) ?? null, requestedBy: (r.requested_by as string | null) ?? null,
    createdAt: String(r.created_at), updatedAt: String(r.updated_at),
  };
  base.valid = isQuoteValid({ validFrom, validUntil }, onDate);
  base.status = quoteStatus({ validFrom, validUntil }, onDate);
  return base;
}

export function listQuotes(tenantId: string, opts: { productId?: string; supplierId?: string; onlyValid?: boolean } = {}): QuoteRow[] {
  const params: unknown[] = [tenantId];
  let where = "WHERE q.tenant_id = ?";
  if (opts.productId) { where += " AND q.product_id = ?"; params.push(opts.productId); }
  if (opts.supplierId) { where += " AND q.supplier_id = ?"; params.push(opts.supplierId); }
  const rows = all<Record<string, unknown>>(
    `SELECT q.*, s.name AS supplier_name, p.sku, p.name AS product_name
     FROM supplier_quotes q
     LEFT JOIN suppliers s ON s.id = q.supplier_id AND s.tenant_id = q.tenant_id
     LEFT JOIN products p ON p.id = q.product_id
     ${where} ORDER BY q.updated_at DESC`, ...(params as never[]));
  let out = rows.map((r) => mapQuote(r));
  if (opts.onlyValid) out = out.filter((q) => q.valid);
  return out;
}

export interface CreateQuoteInput {
  tenantId: string;
  actor: string;
  supplierId: string;
  productId: string;
  unitPriceCents: number;
  currency?: string;
  validFrom?: string | null;
  validUntil?: string | null;
  source?: string;
  note?: string | null;
}

export function createQuote(input: CreateQuoteInput): QuoteRow {
  const t = input.tenantId;
  if (!get("SELECT 1 FROM suppliers WHERE tenant_id=? AND id=?", t, input.supplierId)) throw notFound("供应商不存在");
  if (!get("SELECT 1 FROM products WHERE tenant_id=? AND id=?", t, input.productId)) throw notFound("产品不存在");
  if (!Number.isFinite(input.unitPriceCents) || input.unitPriceCents < 0) throw badRequest("报价单价不能为负");
  const validFrom = input.validFrom ?? null;
  const validUntil = input.validUntil ?? null;
  if (validFrom && validUntil && validUntil < validFrom) throw badRequest("有效期结束不能早于开始");
  const now = nowIso();
  const id = uuid();
  try {
    run(
      `INSERT INTO supplier_quotes (id, tenant_id, supplier_id, product_id, unit_price_cents, currency, valid_from, valid_until, source, note, requested_by, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, t, input.supplierId, input.productId, Math.floor(input.unitPriceCents), input.currency ?? "CNY",
      validFrom, validUntil, input.source ?? "manual", input.note ?? null, input.actor, now, now,
    );
  } catch (e) {
    if (/UNIQUE constraint failed/i.test((e as Error).message)) throw badRequest("同一供应商/物料/生效日期已存在报价");
    throw e;
  }
  const row = get<Record<string, unknown>>(
    `SELECT q.*, s.name AS supplier_name, p.sku, p.name AS product_name
     FROM supplier_quotes q LEFT JOIN suppliers s ON s.id=q.supplier_id AND s.tenant_id=q.tenant_id
     LEFT JOIN products p ON p.id=q.product_id WHERE q.tenant_id=? AND q.id=?`, t, id)!;
  appendAudit({
    tenantId: t, actor: input.actor, actorKind: "human", event: "SUPPLIER_QUOTE_CREATED",
    object: id, detail: `supplier=${input.supplierId} product=${input.productId} priceCents=${input.unitPriceCents} currency=${input.currency ?? "CNY"}`,
  });
  return mapQuote(row);
}

/** Find the best valid quote for a product (lowest valid unit price), or null. */
export function bestValidQuote(tenantId: string, productId: string, onDate = todayIso()): QuoteRow | null {
  const rows = listQuotes(tenantId, { productId }).filter((q) => isQuoteValid(q, onDate));
  if (rows.length === 0) return null;
  rows.sort((a, b) => a.unitPriceCents - b.unitPriceCents);
  return rows[0];
}

/** Quote coverage: for each product, best valid quote or null (待询价). */
export function quoteCoverage(tenantId: string, onDate = todayIso()): Array<{
  productId: string; sku?: string; productName?: string;
  bestQuote: QuoteRow | null; quoteCount: number; pricingStatus: "quoted" | "missing_price";
}> {
  const products = all<{ id: string; sku: string; name: string }>(
    "SELECT id, sku, name FROM products WHERE tenant_id = ? ORDER BY sku", tenantId);
  const quotes = listQuotes(tenantId);
  const byProduct = new Map<string, QuoteRow[]>();
  for (const q of quotes) {
    const arr = byProduct.get(q.productId) ?? [];
    arr.push(q);
    byProduct.set(q.productId, arr);
  }
  return products.map((p) => {
    const all = byProduct.get(p.id) ?? [];
    const valid = all.filter((q) => isQuoteValid(q, onDate)).sort((a, b) => a.unitPriceCents - b.unitPriceCents);
    return {
      productId: p.id, sku: p.sku, productName: p.name,
      bestQuote: valid[0] ?? null,
      quoteCount: all.length,
      pricingStatus: valid.length > 0 ? "quoted" : "missing_price",
    };
  });
}

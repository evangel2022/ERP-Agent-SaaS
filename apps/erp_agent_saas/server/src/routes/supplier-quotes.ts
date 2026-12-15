/**
 * OSS 0.3.2 (P3) — Supplier quote routes (minimal viable).
 *
 *   GET  /api/inventory/quotes                list quotes (filters)
 *   GET  /api/inventory/quotes/coverage       per-product best valid quote / 待询价
 *   POST /api/inventory/quotes                create a quote (write:orders)
 *
 * Quotes are MANUAL data entries (no external supplier system is contacted,
 * no inquiries are sent, no payments). A missing or expired quote is reported
 * as `missing_price` (待询价) — never fabricated.
 */
import { getRoute, postRoute } from "../http.js";
import { asObject, str, int, num, requireId } from "../lib/validate.js";
import { requirePermission } from "../lib/auth.js";
import { listQuotes, createQuote, quoteCoverage } from "../inventory/supplier-quotes.js";
import { badRequest } from "../lib/errors.js";

function toYuan(cents: number): number { return cents / 100; }

function mapQuoteOut(q: ReturnType<typeof listQuotes>[number]) {
  return {
    id: q.id, supplierId: q.supplierId, supplierName: q.supplierName ?? null,
    productId: q.productId, sku: q.sku ?? null, productName: q.productName ?? null,
    unitPrice: toYuan(q.unitPriceCents), unitPriceCents: q.unitPriceCents,
    currency: q.currency, validFrom: q.validFrom, validUntil: q.validUntil,
    source: q.source, note: q.note, requestedBy: q.requestedBy,
    createdAt: q.createdAt, updatedAt: q.updatedAt, valid: q.valid, status: q.status,
  };
}

export function registerSupplierQuoteRoutes(): void {
  getRoute("/api/inventory/quotes", (ctx) => {
    const t = ctx.session!.tenantId;
    const productId = ctx.query.get("productId") || undefined;
    const supplierId = ctx.query.get("supplierId") || undefined;
    const onlyValid = ctx.query.get("onlyValid") === "1";
    const quotes = listQuotes(t, { productId, supplierId, onlyValid });
    return { quotes: quotes.map(mapQuoteOut), count: quotes.length };
  }, { perm: "read:all" });

  getRoute("/api/inventory/quotes/coverage", (ctx) => {
    const t = ctx.session!.tenantId;
    const coverage = quoteCoverage(t);
    return {
      coverage: coverage.map((c) => ({
        productId: c.productId, sku: c.sku ?? null, productName: c.productName ?? null,
        pricingStatus: c.pricingStatus,
        quoteCount: c.quoteCount,
        bestQuote: c.bestQuote ? mapQuoteOut(c.bestQuote) : null,
      })),
      note: "没有有效报价时为 missing_price（待询价）；不虚构报价，不向供应商自动询价。",
    };
  }, { perm: "read:all" });

  postRoute("/api/inventory/quotes", (ctx) => {
    requirePermission(ctx.session!, "write:orders");
    const t = ctx.session!.tenantId;
    const body = asObject(ctx.body);
    const supplierId = requireId(str(body, "supplierId"), "supplierId");
    const productId = requireId(str(body, "productId"), "productId");
    // accept unitPrice (yuan) or unitPriceCents
    let unitPriceCents: number;
    if (body.unitPriceCents !== undefined && body.unitPriceCents !== null) {
      unitPriceCents = int(body, "unitPriceCents", { min: 0, max: 100_000_000_000 });
    } else {
      unitPriceCents = Math.round(num(body, "unitPrice", { min: 0 }) * 100);
    }
    const currency = str(body, "currency", { optional: true }) || "CNY";
    const validFrom = str(body, "validFrom", { optional: true }) || null;
    const validUntil = str(body, "validUntil", { optional: true }) || null;
    if (validFrom && !/^\d{4}-\d{2}-\d{2}$/.test(validFrom)) throw badRequest("validFrom 必须为 YYYY-MM-DD");
    if (validUntil && !/^\d{4}-\d{2}-\d{2}$/.test(validUntil)) throw badRequest("validUntil 必须为 YYYY-MM-DD");
    const q = createQuote({
      tenantId: t, actor: ctx.session!.email,
      supplierId, productId, unitPriceCents, currency,
      validFrom, validUntil,
      source: str(body, "source", { optional: true }) || "manual",
      note: str(body, "note", { optional: true }) || null,
    });
    return { quote: mapQuoteOut(q) };
  }, { perm: "write:orders" });
}

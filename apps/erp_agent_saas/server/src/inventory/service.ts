/**
 * OSS 0.3.0 — Inventory Intelligence service layer.
 *
 * Gathers real, tenant-scoped inventory data and runs the pure engine from
 * `replenishment.ts`. No fabrication: every field comes from persisted rows or
 * is tagged as an assumption by the engine.
 */
import { all, get } from "../db/client.js";
import { computeReplenishment, DEFAULTS, type InventorySnapshotRow, type ProcurementPolicy } from "./replenishment.js";

export interface InventoryIntelligenceOptions {
  warehouseId?: string;
  category?: string;
  risk?: string;
  includeOk?: boolean;
}

export interface RiskSummary {
  out_of_stock: number;
  low: number;
  excess: number;
  ok: number;
  unknown: number;
  total: number;
}

function loadPolicies(tenantId: string): Map<string, ProcurementPolicy> {
  const rows = all<{
    product_id: string; warehouse_id: string; safety_stock: number;
    min_order_qty: number; pack_multiple: number;
    preferred_supplier_id: string | null; lead_days_override: number | null;
  }>(
    `SELECT product_id, warehouse_id, safety_stock, min_order_qty, pack_multiple,
            preferred_supplier_id, lead_days_override
     FROM inventory_procurement_policies WHERE tenant_id = ?`, tenantId);
  const map = new Map<string, ProcurementPolicy>();
  for (const r of rows) {
    map.set(`${r.product_id}@${r.warehouse_id}`, {
      safetyStock: Number(r.safety_stock) || 0,
      minOrderQty: Number(r.min_order_qty) || 1,
      packMultiple: Number(r.pack_multiple) || 1,
      preferredSupplierId: r.preferred_supplier_id,
      leadDaysOverride: r.lead_days_override === null || r.lead_days_override === undefined ? null : Number(r.lead_days_override),
    });
  }
  return map;
}

/** In-transit qty per product: submitted purchase orders not yet received. */
function loadInTransit(tenantId: string): Map<string, { qty: number; orders: number }> {
  const rows = all<{ product_id: string; qty: number; order_count: number }>(
    `SELECT l.product_id, SUM(l.qty) AS qty, COUNT(DISTINCT o.id) AS order_count
     FROM purchase_order_lines l JOIN purchase_orders o ON o.id = l.order_id
     WHERE o.tenant_id = ? AND o.status = 'submitted'
     GROUP BY l.product_id`, tenantId);
  const map = new Map<string, { qty: number; orders: number }>();
  for (const r of rows) map.set(r.product_id, { qty: Number(r.qty) || 0, orders: Number(r.order_count) || 0 });
  return map;
}

/**
 * Recent demand per product from sales order lines on confirmed/fulfilled/invoiced
 * orders within the last `windowDays`. Returns quantity and the actual window.
 */
function loadRecentDemand(tenantId: string, windowDays: number): Map<string, { qty: number; windowDays: number }> {
  const since = new Date(Date.now() - windowDays * 86400000).toISOString().slice(0, 10);
  const rows = all<{ product_id: string; qty: number }>(
    `SELECT l.product_id, SUM(l.qty) AS qty
     FROM sales_order_lines l JOIN sales_orders o ON o.id = l.order_id
     WHERE o.tenant_id = ? AND o.order_date >= ? AND o.status IN ('confirmed','fulfilled','invoiced')
     GROUP BY l.product_id`, tenantId, since);
  const map = new Map<string, { qty: number; windowDays: number }>();
  for (const r of rows) map.set(r.product_id, { qty: Number(r.qty) || 0, windowDays });
  return map;
}

/** Build snapshots for every (product, warehouse) balance row of the tenant. */
export function gatherSnapshots(
  tenantId: string,
  opts: InventoryIntelligenceOptions = {},
): InventorySnapshotRow[] {
  const policies = loadPolicies(tenantId);
  const inTransit = loadInTransit(tenantId);
  const demand = loadRecentDemand(tenantId, DEFAULTS.demandWindowDays);

  const rows = all<{
    product_id: string; warehouse_id: string; on_hand: number; allocated: number; reorder_point: number;
    sku: string; name: string; category: string | null; unit: string | null;
  }>(
    `SELECT sb.product_id, sb.warehouse_id, sb.on_hand, sb.allocated, sb.reorder_point,
            p.sku, p.name, p.category, p.unit
     FROM stock_balances sb JOIN products p ON p.id = sb.product_id
     WHERE sb.tenant_id = ? ORDER BY p.sku, sb.warehouse_id`, tenantId);

  const snapshots: InventorySnapshotRow[] = [];
  for (const r of rows) {
    const key = `${r.product_id}@${r.warehouse_id}`;
    const tr = inTransit.get(r.product_id);
    const dm = demand.get(r.product_id);
    snapshots.push({
      tenantId,
      productId: r.product_id,
      warehouseId: r.warehouse_id,
      sku: r.sku,
      name: r.name,
      category: r.category,
      unit: r.unit,
      onHand: Number(r.on_hand) || 0,
      allocated: Number(r.allocated) || 0,
      reorderPoint: Number(r.reorder_point) || 0,
      inTransit: tr?.qty ?? 0,
      inTransitOrders: tr?.orders ?? 0,
      policy: policies.get(key) ?? null,
      recentDemandQty: dm?.qty ?? null,
      demandWindowDays: dm?.windowDays ?? null,
    });
  }
  return snapshots;
}

export interface RiskAnalysisResult {
  generatedAt: string;
  dataSources: string[];
  assumptions: string[];
  filters: { warehouseId: string | null; category: string | null; risk: string | null };
  summary: RiskSummary;
  items: ReturnType<typeof computeReplenishment>[];
  riskLevels: Array<{ key: string; label: string; count: number }>;
  warehouses: Array<{ id: string; code: string; name: string }>;
}

/** Full inventory risk analysis (P0). */
export function analyzeInventoryRisk(tenantId: string, opts: InventoryIntelligenceOptions = {}): RiskAnalysisResult {
  const snapshots = gatherSnapshots(tenantId, opts);
  const items = snapshots.map((s) => computeReplenishment(s));

  const warehouses = all<{ id: string; code: string; name: string }>(
    "SELECT id, code, name FROM warehouses WHERE tenant_id = ? ORDER BY code", tenantId);

  const filtered = items.filter((it) => {
    if (opts.warehouseId && it.warehouseId !== opts.warehouseId) return false;
    if (opts.category && (it.category ?? "") !== opts.category) return false;
    if (opts.risk && opts.risk !== "all") {
      if (opts.risk === "risk") {
        if (!["out_of_stock", "low"].includes(it.risk)) return false;
      } else if (it.risk !== opts.risk) {
        return false;
      }
    }
    if (opts.includeOk === false && it.risk === "ok") return false;
    return true;
  });

  const summary: RiskSummary = { out_of_stock: 0, low: 0, excess: 0, ok: 0, unknown: 0, total: filtered.length };
  for (const it of filtered) summary[it.risk] += 1;

  return {
    generatedAt: new Date().toISOString(),
    dataSources: [
      "stock_balances (on_hand, allocated, reorder_point)",
      "products (sku, name, category, unit)",
      "warehouses (code, name)",
      "purchase_orders + purchase_order_lines where status='submitted' (in-transit)",
      "sales_order_lines + sales_orders where status in (confirmed, fulfilled, invoiced) last 30d (demand)",
      "inventory_procurement_policies (optional configured safety/min/pack/lead)",
    ],
    assumptions: [
      "未配置采购策略时，安全库存回退为 reorder_point（假设）",
      "最低采购量默认 1、包装倍数默认 1（假设，除非配置）",
      "供货周期默认 7 天（假设，除非配置 lead_days_override）",
      "历史需求不足 30 天时降级为规则型补货建议",
    ],
    filters: {
      warehouseId: opts.warehouseId ?? null,
      category: opts.category ?? null,
      risk: opts.risk ?? null,
    },
    summary,
    items: filtered,
    riskLevels: [
      { key: "out_of_stock", label: "缺货", count: summary.out_of_stock },
      { key: "low", label: "低库存", count: summary.low },
      { key: "excess", label: "库存积压", count: summary.excess },
      { key: "ok", label: "正常", count: summary.ok },
      { key: "unknown", label: "未知", count: summary.unknown },
    ],
    warehouses,
  };
}

/** Replenishment suggestions = risk items that actually need ordering. */
export function replenishmentSuggestions(
  tenantId: string,
  opts: InventoryIntelligenceOptions = {},
): { generatedAt: string; count: number; items: ReturnType<typeof computeReplenishment>[] } {
  const analysis = analyzeInventoryRisk(tenantId, opts);
  const items = analysis.items
    .filter((it) => it.suggestedQty > 0)
    .sort((a, b) => b.suggestedQty - a.suggestedQty || a.sku.localeCompare(b.sku));
  return { generatedAt: analysis.generatedAt, count: items.length, items };
}

/** Read a single snapshot (used by tests/tools). */
export function snapshotFor(tenantId: string, productId: string, warehouseId: string): InventorySnapshotRow | undefined {
  return gatherSnapshots(tenantId).find((s) => s.productId === productId && s.warehouseId === warehouseId);
}

export function countPolicies(tenantId: string): number {
  return Number(get<{ n: number }>("SELECT COUNT(*) AS n FROM inventory_procurement_policies WHERE tenant_id = ?", tenantId)?.n ?? 0);
}

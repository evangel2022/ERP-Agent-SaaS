/**
 * OSS 0.3.0 — Inventory Intelligence: pure replenishment calculation engine.
 *
 * This module contains NO database access and NO side effects, so every rule
 * below can be unit-tested in isolation. The API layer feeds it real,
 * tenant-scoped rows; the Agent tools call the same functions.
 *
 * DATA PROVENANCE (every output number is tagged):
 *   verified   — read directly from persisted business rows (stock_balances,
 *                sales_order_lines, purchase_order_lines, stock_movements ...)
 *   missing    — not available in the current data model (e.g. no demand
 *                history, no supplier quote)
 *   assumption — a documented fallback value used when nothing is configured
 *   configured — a value the user/tenant explicitly configured
 *                (inventory_procurement_policies)
 *
 * Core formulas (documented in the Inventory Intelligence documentation):
 *
 *   available        = on_hand - allocated + in_transit        [in_transit is counted]
 *   net_demand       = forecast_demand + safety_stock - available
 *   suggested_qty    = round_up(max(0, net_demand), pack_multiple), at least min_order_qty
 *                      when net_demand > 0
 *
 * forecast_demand is intentionally conservative: when there is not enough
 * historical demand the engine DEGRADES to a rule-based suggestion and says so
 * (`demandBasis: "rule"`), rather than pretending to have a forecast.
 */

export type Provenance = "verified" | "missing" | "assumption" | "configured";

export interface InventorySnapshotRow {
  tenantId: string;
  productId: string;
  warehouseId: string;
  sku: string;
  name: string;
  category?: string | null;
  unit?: string | null;
  /** on_hand in stock_balances */
  onHand: number;
  /** allocated in stock_balances */
  allocated: number;
  /** reorder_point from stock_balances (per product+warehouse) */
  reorderPoint: number;
  /** in-transit quantity from submitted purchase orders (0 when none) */
  inTransit: number;
  inTransitOrders?: number;
  /** optional configured policy row */
  policy?: ProcurementPolicy | null;
  /** optional recent demand info (from sales_order_lines by qty, last 90 days) */
  recentDemandQty?: number | null;
  demandWindowDays?: number | null;
}

export interface ProcurementPolicy {
  safetyStock: number;
  minOrderQty: number;
  packMultiple: number;
  preferredSupplierId?: string | null;
  leadDaysOverride?: number | null;
}

export interface ReplenishmentBasisItem {
  key: string;
  label: string;
  value: number | string | null;
  unit?: string;
  provenance: Provenance;
  note?: string;
}

export type RiskLevel = "out_of_stock" | "low" | "excess" | "ok" | "unknown";

export interface ReplenishmentSuggestion {
  productId: string;
  warehouseId: string;
  sku: string;
  name: string;
  category?: string | null;
  unit?: string | null;

  onHand: number;
  allocated: number;
  available: number; // on_hand - allocated + inTransit
  onHandOnly: number; // on_hand - allocated (excluding in transit)
  reorderPoint: number;
  inTransit: number;
  safetyStock: number;
  netDemand: number;
  suggestedQty: number;
  minOrderQty: number;
  packMultiple: number;
  leadDays: number | null;
  recentDemandQty: number | null;
  demandWindowDays: number | null;
  demandBasis: "rule" | "history";
  risk: RiskLevel;
  reasons: {
    safetyStock: Provenance;
    minOrderQty: Provenance;
    packMultiple: Provenance;
    inTransit: Provenance;
    decision: "rule-based" | "history-based";
  };
  basis: ReplenishmentBasisItem[];
  budgetEstimateYuan: number | null;
  budgetEstimateProvenance: Provenance;
  missing: string[];
}

export interface ComputeOptions {
  /** default lead time days when no supplier/policy provides one */
  defaultLeadDays?: number;
  /** minimum history days before a demand-based forecast is considered reliable */
  minHistoryDays?: number;
}

export const DEFAULTS = {
  /** safety_stock default when no policy row exists */
  safetyStockFallback: 0,
  minOrderQtyFallback: 1,
  packMultipleFallback: 1,
  defaultLeadDays: 7,
  demandWindowDays: 30,
  /** require at least this many days of history before using a history-based demand */
  minHistoryDays: 30,
} as const;

function roundUpToMultiple(value: number, multiple: number): number {
  const m = Number.isFinite(multiple) && multiple > 0 ? Math.floor(multiple) : 1;
  return Math.ceil(value / m) * m;
}

function clampInt(v: unknown, min: number, max: number): number | null {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  const f = Math.floor(n);
  if (f < min || f > max) return null;
  return f;
}

/**
 * Compute a replenishment suggestion for one (product, warehouse) snapshot.
 *
 * Pure function. All arithmetic is integer units (the existing model uses
 * integer stock). Money is not computed here (no reliable price in stock rows).
 */
export function computeReplenishment(
  row: InventorySnapshotRow,
  options: ComputeOptions = {},
): ReplenishmentSuggestion {
  const defaultLeadDays = options.defaultLeadDays ?? DEFAULTS.defaultLeadDays;
  const minHistoryDays = options.minHistoryDays ?? DEFAULTS.minHistoryDays;
  const demandWindowDays = row.demandWindowDays ?? DEFAULTS.demandWindowDays;

  const onHand = Math.max(0, Math.floor(Number(row.onHand) || 0));
  const allocated = Math.max(0, Math.floor(Number(row.allocated) || 0));
  const reorderPoint = Math.max(0, Math.floor(Number(row.reorderPoint) || 0));
  const inTransit = Math.max(0, Math.floor(Number(row.inTransit) || 0));

  const available = onHand - allocated + inTransit;
  const onHandOnly = onHand - allocated;

  // ---- safety stock / min order / pack multiple -------------------------
  const policy = row.policy ?? null;
  let safetyStock: number;
  let safetyProvenance: Provenance;
  if (policy) {
    safetyStock = Math.max(0, Math.floor(Number(policy.safetyStock) || 0));
    safetyProvenance = "configured";
  } else {
    // No policy configured: use the existing reorder_point as the safety floor.
    // This is an ASSUMPTION derived from the current model, not a configured value.
    safetyStock = reorderPoint;
    safetyProvenance = "assumption";
  }

  let minOrderQty: number;
  let minOrderProvenance: Provenance;
  if (policy && Number.isFinite(Number(policy.minOrderQty)) && Number(policy.minOrderQty) > 0) {
    minOrderQty = Math.max(1, Math.floor(Number(policy.minOrderQty)));
    minOrderProvenance = "configured";
  } else {
    minOrderQty = DEFAULTS.minOrderQtyFallback;
    minOrderProvenance = "assumption";
  }

  let packMultiple: number;
  let packProvenance: Provenance;
  if (policy && Number.isFinite(Number(policy.packMultiple)) && Number(policy.packMultiple) > 0) {
    packMultiple = Math.max(1, Math.floor(Number(policy.packMultiple)));
    packProvenance = "configured";
  } else {
    packMultiple = DEFAULTS.packMultipleFallback;
    packProvenance = "assumption";
  }

  // ---- demand / forecast ------------------------------------------------
  // History-based demand is only used when we have a demand window that
  // qualifies. Otherwise we degrade to rule-based (no fake forecast).
  const hasHistory =
    row.recentDemandQty !== null &&
    row.recentDemandQty !== undefined &&
    Number.isFinite(Number(row.recentDemandQty)) &&
    (row.demandWindowDays ?? 0) >= minHistoryDays;

  let forecastDemand: number;
  let demandBasis: "rule" | "history";
  if (hasHistory) {
    // history-based: observed demand over the window (rounded up to whole units)
    forecastDemand = Math.max(0, Math.ceil(Number(row.recentDemandQty)));
    demandBasis = "history";
  } else {
    // rule-based: no fake forecast. Use the gap to the safety floor plus what
    // is already allocated, so "we need enough to cover the safety level".
    forecastDemand = Math.max(0, reorderPoint - onHand + allocated);
    demandBasis = "rule";
  }

  // ---- net demand & suggested qty --------------------------------------
  const netDemand = forecastDemand + safetyStock - available;

  let suggestedQty = 0;
  if (netDemand > 0) {
    const rounded = roundUpToMultiple(netDemand, packMultiple);
    suggestedQty = Math.max(minOrderQty, rounded);
  }

  // ---- risk -------------------------------------------------------------
  let risk: RiskLevel;
  if (reorderPoint <= 0) {
    risk = "unknown";
  } else if (onHandOnly <= 0) {
    risk = "out_of_stock";
  } else if (onHandOnly < reorderPoint) {
    risk = "low";
  } else if (onHandOnly > reorderPoint * 3) {
    risk = "excess";
  } else {
    risk = "ok";
  }

  // ---- lead days --------------------------------------------------------
  let leadDays: number | null = null;
  if (policy && policy.leadDaysOverride !== null && policy.leadDaysOverride !== undefined && Number.isFinite(Number(policy.leadDaysOverride))) {
    leadDays = Math.max(0, Math.floor(Number(policy.leadDaysOverride)));
  } else {
    leadDays = defaultLeadDays;
  }

  // ---- provenance / missing fields -------------------------------------
  const missing: string[] = [];
  if (!policy) {
    missing.push("未配置采购策略（safety_stock/min_order_qty/pack_multiple 使用规则假设）");
  }
  if (!hasHistory) {
    missing.push("缺少足够历史需求数据（按规则型补货计算）");
  }
  if (inTransit === 0) {
    // not missing, simply zero — keep out of missing list
  }

  const basis: ReplenishmentBasisItem[] = [
    { key: "onHand", label: "现有库存", value: onHand, provenance: "verified", note: "stock_balances.on_hand" },
    { key: "allocated", label: "已分配", value: allocated, provenance: "verified", note: "stock_balances.allocated" },
    { key: "inTransit", label: "在途采购", value: inTransit, provenance: inTransit > 0 ? "verified" : "verified", note: "submitted 采购单未收货数量" },
    { key: "available", label: "可用库存", value: available, provenance: "verified", note: "现有库存 - 已分配 + 在途" },
    { key: "safetyStock", label: "安全库存", value: safetyStock, provenance: safetyProvenance, note: safetyProvenance === "configured" ? "采购策略配置" : "回退：使用 reorder_point" },
    { key: "recentDemandQty", label: "窗口内需求", value: row.recentDemandQty ?? null, provenance: row.recentDemandQty === null || row.recentDemandQty === undefined ? "missing" : "verified", unit: "件", note: `近 ${demandWindowDays} 天销售订单行数量（若有）` },
    { key: "forecastDemand", label: "预测/规则需求", value: forecastDemand, provenance: demandBasis === "history" ? "verified" : "assumption", unit: "件", note: demandBasis === "history" ? "历史需求" : "规则型：覆盖安全库存缺口" },
    { key: "netDemand", label: "净需求", value: netDemand, provenance: "verified", note: "预测需求 + 安全库存 - 可用库存" },
    { key: "minOrderQty", label: "最低采购量", value: minOrderQty, provenance: minOrderProvenance },
    { key: "packMultiple", label: "采购包装倍数", value: packMultiple, provenance: packProvenance },
    { key: "leadDays", label: "供货周期(天)", value: leadDays, provenance: policy?.leadDaysOverride != null ? "configured" : "assumption", note: "默认 7 天，除非配置/供应商覆盖" },
  ];

  return {
    productId: row.productId,
    warehouseId: row.warehouseId,
    sku: row.sku,
    name: row.name,
    category: row.category ?? null,
    unit: row.unit ?? null,
    onHand,
    allocated,
    available,
    onHandOnly,
    reorderPoint,
    inTransit,
    safetyStock,
    netDemand,
    suggestedQty,
    minOrderQty,
    packMultiple,
    leadDays,
    recentDemandQty: row.recentDemandQty ?? null,
    demandWindowDays: row.recentDemandQty != null ? demandWindowDays : null,
    demandBasis,
    risk,
    reasons: {
      safetyStock: safetyProvenance,
      minOrderQty: minOrderProvenance,
      packMultiple: packProvenance,
      inTransit: "verified",
      decision: demandBasis === "history" ? "history-based" : "rule-based",
    },
    basis,
    budgetEstimateYuan: null,
    budgetEstimateProvenance: "missing",
    missing,
  };
}

/**
 * Build a purchase-draft item list from suggestions.
 * Never fabricates a unit price: when a price is unavailable it is marked
 * `missing_price` and `unitPriceCents` is null.
 */
export interface DraftItemInput {
  productId: string;
  qty: number;
  unitPriceCents: number | null;
  productCostCents?: number | null;
}

export interface DraftItemComputed {
  productId: string;
  qty: number;
  unitPriceCents: number | null;
  amountCents: number;
  pricingStatus: "quoted" | "missing_price";
  note?: string;
}

export function buildDraftItems(
  items: DraftItemInput[],
  opts: { allowCostFallback?: boolean } = {},
): { items: DraftItemComputed[]; totalCents: number; pricingComplete: boolean; missingPriceCount: number } {
  const computed: DraftItemComputed[] = [];
  let totalCents = 0;
  let missing = 0;
  for (const it of items) {
    const qty = Math.max(0, Math.floor(Number(it.qty) || 0));
    let price: number | null = null;
    if (it.unitPriceCents !== null && it.unitPriceCents !== undefined && Number.isFinite(Number(it.unitPriceCents)) && Number(it.unitPriceCents) >= 0) {
      price = Math.floor(Number(it.unitPriceCents));
    } else if (opts.allowCostFallback && it.productCostCents !== null && it.productCostCents !== undefined && Number.isFinite(Number(it.productCostCents)) && Number(it.productCostCents) > 0) {
      price = Math.floor(Number(it.productCostCents));
    }
    if (price === null) {
      missing += 1;
      computed.push({ productId: it.productId, qty, unitPriceCents: null, amountCents: 0, pricingStatus: "missing_price", note: "待询价（无可靠报价，未填价格）" });
    } else {
      const amount = qty * price;
      totalCents += amount;
      computed.push({ productId: it.productId, qty, unitPriceCents: price, amountCents: amount, pricingStatus: "quoted" });
    }
  }
  return { items: computed, totalCents, pricingComplete: missing === 0, missingPriceCount: missing };
}

/** Deterministic digest payload for a purchase-draft approval. */
export interface DraftApprovalArgs {
  draftId: string;
  supplierId: string;
  warehouseId: string;
  currency: string;
  totalCents: number;
  items: Array<{ productId: string; qty: number; unitPriceCents: number | null }>;
}

export function buildDraftApprovalArgs(d: {
  draftId: string;
  supplierId: string;
  warehouseId: string;
  currency: string;
  totalCents: number;
  items: Array<{ productId: string; qty: number; unitPriceCents: number | null }>;
}): DraftApprovalArgs {
  return {
    draftId: d.draftId,
    supplierId: d.supplierId,
    warehouseId: d.warehouseId,
    currency: d.currency,
    totalCents: d.totalCents,
    items: d.items
      .map((i) => ({ productId: i.productId, qty: i.qty, unitPriceCents: i.unitPriceCents }))
      .sort((a, b) => (a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0)),
  };
}



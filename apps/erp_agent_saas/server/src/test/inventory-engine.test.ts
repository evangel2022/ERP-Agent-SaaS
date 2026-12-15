import { describe, it, expect } from "vitest";
import {
  computeReplenishment,
  buildDraftItems,
  buildDraftApprovalArgs,
  DEFAULTS,
  type InventorySnapshotRow,
} from "../inventory/replenishment.js";

/**
 * OSS 0.3.0 — unit tests for the pure replenishment engine.
 * No DB, no HTTP: every rule is exercised in isolation.
 */

const base: InventorySnapshotRow = {
  tenantId: "t1", productId: "p1", warehouseId: "w1",
  sku: "SKU-1", name: "测试物料",
  onHand: 5, allocated: 0, reorderPoint: 10, inTransit: 0,
};

describe("computeReplenishment — available stock", () => {
  it("available = on_hand - allocated + in_transit", () => {
    const s = computeReplenishment({ ...base, onHand: 8, allocated: 3, inTransit: 4 });
    expect(s.available).toBe(9);
    expect(s.onHandOnly).toBe(5);
  });

  it("clamps negative on_hand/allocated/in_transit to 0", () => {
    const s = computeReplenishment({ ...base, onHand: -5, allocated: -2, inTransit: -1 });
    expect(s.onHand).toBe(0);
    expect(s.allocated).toBe(0);
    expect(s.inTransit).toBe(0);
    expect(s.available).toBe(0);
  });

  it("available can be negative when allocated > on_hand", () => {
    const s = computeReplenishment({ ...base, onHand: 2, allocated: 5 });
    expect(s.available).toBe(-3);
  });
});

describe("computeReplenishment — safety stock / min order / pack multiple", () => {
  it("without a policy: safety stock falls back to reorder_point (assumption)", () => {
    const s = computeReplenishment(base);
    expect(s.safetyStock).toBe(10);
    expect(s.reasons.safetyStock).toBe("assumption");
    expect(s.reasons.minOrderQty).toBe("assumption");
    expect(s.reasons.packMultiple).toBe("assumption");
  });

  it("with a policy: values are marked configured", () => {
    const s = computeReplenishment({
      ...base,
      policy: { safetyStock: 20, minOrderQty: 5, packMultiple: 10 },
    });
    expect(s.safetyStock).toBe(20);
    expect(s.minOrderQty).toBe(5);
    expect(s.packMultiple).toBe(10);
    expect(s.reasons.safetyStock).toBe("configured");
  });

  it("rounds suggested qty UP to the pack multiple", () => {
    // available = 5-0+0 = 5; safety = 20; rule forecast = max(0, 10-5+0)=5
    // net = 5 + 20 - 5 = 20 -> roundUp(20, 10) = 20
    const s = computeReplenishment({ ...base, policy: { safetyStock: 20, minOrderQty: 1, packMultiple: 10 } });
    expect(s.netDemand).toBe(20);
    expect(s.suggestedQty).toBe(20);
  });

  it("applies min order qty when net demand is small", () => {
    // onHand 9, reorder 10 -> rule forecast=1, safety=10, available=9 => net=2
    // pack=1, minOrder=50 => suggested 50
    const s = computeReplenishment({
      ...base, onHand: 9, allocated: 0,
      policy: { safetyStock: 10, minOrderQty: 50, packMultiple: 1 },
    });
    expect(s.netDemand).toBe(2);
    expect(s.suggestedQty).toBe(50);
  });

  it("suggests 0 when there is enough stock", () => {
    const s = computeReplenishment({ ...base, onHand: 100, allocated: 0, reorderPoint: 10 });
    expect(s.netDemand).toBeLessThanOrEqual(0);
    expect(s.suggestedQty).toBe(0);
  });

  it("suggestedQty is always a non-negative integer", () => {
    for (const onHand of [0, 1, 3, 5, 10, 50]) {
      for (const pack of [1, 2, 5, 10]) {
        const s = computeReplenishment({ ...base, onHand, policy: { safetyStock: 10, minOrderQty: 1, packMultiple: pack } });
        expect(Number.isInteger(s.suggestedQty)).toBe(true);
        expect(s.suggestedQty).toBeGreaterThanOrEqual(0);
        expect(s.suggestedQty % pack).toBe(0);
      }
    }
  });
});

describe("computeReplenishment — demand / degrade to rule-based", () => {
  it("uses rule-based demand when no history is present and says so", () => {
    const s = computeReplenishment(base);
    expect(s.demandBasis).toBe("rule");
    expect(s.reasons.decision).toBe("rule-based");
    expect(s.missing.some((m) => m.includes("历史需求"))).toBe(true);
  });

  it("uses history-based demand when a qualifying window is provided", () => {
    const s = computeReplenishment({
      ...base, onHand: 5,
      recentDemandQty: 12, demandWindowDays: 90,
      policy: { safetyStock: 10, minOrderQty: 1, packMultiple: 1 },
    });
    expect(s.demandBasis).toBe("history");
    // available=5, forecast=12, safety=10 => net=17
    expect(s.netDemand).toBe(17);
    expect(s.suggestedQty).toBe(17);
  });

  it("ignores history shorter than minHistoryDays and degrades to rule", () => {
    const s = computeReplenishment({
      ...base, recentDemandQty: 99, demandWindowDays: 7,
    }, { minHistoryDays: 30 });
    expect(s.demandBasis).toBe("rule");
  });
});

describe("computeReplenishment — risk classification", () => {
  it("out_of_stock when on_hand_only <= 0", () => {
    expect(computeReplenishment({ ...base, onHand: 0 }).risk).toBe("out_of_stock");
    expect(computeReplenishment({ ...base, onHand: 2, allocated: 5 }).risk).toBe("out_of_stock");
  });
  it("low when on_hand_only < reorder_point", () => {
    expect(computeReplenishment({ ...base, onHand: 9, allocated: 0, reorderPoint: 10 }).risk).toBe("low");
  });
  it("ok when at/above reorder but not excessive", () => {
    expect(computeReplenishment({ ...base, onHand: 10, allocated: 0, reorderPoint: 10 }).risk).toBe("ok");
    expect(computeReplenishment({ ...base, onHand: 20, allocated: 0, reorderPoint: 10 }).risk).toBe("ok");
  });
  it("excess when on_hand_only > 3x reorder_point", () => {
    expect(computeReplenishment({ ...base, onHand: 31, allocated: 0, reorderPoint: 10 }).risk).toBe("excess");
    expect(computeReplenishment({ ...base, onHand: 30, allocated: 0, reorderPoint: 10 }).risk).toBe("ok");
  });
  it("unknown when reorder_point <= 0", () => {
    expect(computeReplenishment({ ...base, reorderPoint: 0 }).risk).toBe("unknown");
  });
});

describe("computeReplenishment — in-transit & lead time", () => {
  it("counts in-transit toward available and reports it as verified", () => {
    const s = computeReplenishment({ ...base, onHand: 5, inTransit: 7 });
    expect(s.available).toBe(12);
    expect(s.reasons.inTransit).toBe("verified");
    expect(s.basis.find((b) => b.key === "inTransit")?.value).toBe(7);
  });
  it("default lead days is an assumption; policy override is configured", () => {
    expect(computeReplenishment(base).leadDays).toBe(DEFAULTS.defaultLeadDays);
    expect(computeReplenishment(base).basis.find((b) => b.key === "leadDays")?.provenance).toBe("assumption");
    const s2 = computeReplenishment({ ...base, policy: { safetyStock: 10, minOrderQty: 1, packMultiple: 1, leadDaysOverride: 21 } });
    expect(s2.leadDays).toBe(21);
    expect(s2.basis.find((b) => b.key === "leadDays")?.provenance).toBe("configured");
  });
});

describe("computeReplenishment — basis is explainable", () => {
  it("returns non-empty basis with provenance for every line", () => {
    const s = computeReplenishment(base);
    expect(s.basis.length).toBeGreaterThanOrEqual(8);
    for (const b of s.basis) {
      expect(b.key).toBeTruthy();
      expect(["verified", "missing", "assumption", "configured"]).toContain(b.provenance);
    }
    expect(s.basis.find((b) => b.key === "available")?.value).toBe(s.available);
    expect(s.basis.find((b) => b.key === "netDemand")?.value).toBe(s.netDemand);
  });

  it("never fabricates a budget estimate", () => {
    const s = computeReplenishment(base);
    expect(s.budgetEstimateYuan).toBeNull();
    expect(s.budgetEstimateProvenance).toBe("missing");
  });

  it("handles garbage numbers defensively (NaN/undefined)", () => {
    const s = computeReplenishment({
      ...base, onHand: Number.NaN as unknown as number, allocated: undefined as unknown as number,
      reorderPoint: Number.NaN as unknown as number, inTransit: undefined as unknown as number,
    });
    expect(Number.isFinite(s.available)).toBe(true);
    expect(Number.isFinite(s.suggestedQty)).toBe(true);
    expect(s.risk).toBe("unknown");
  });
});

describe("buildDraftItems — pricing never fabricated", () => {
  it("marks missing price as missing_price and keeps it out of the total", () => {
    const r = buildDraftItems([
      { productId: "p1", qty: 5, unitPriceCents: 1200 },
      { productId: "p2", qty: 3, unitPriceCents: null },
    ]);
    expect(r.pricingComplete).toBe(false);
    expect(r.missingPriceCount).toBe(1);
    expect(r.totalCents).toBe(5 * 1200);
    const p2 = r.items.find((i) => i.productId === "p2")!;
    expect(p2.unitPriceCents).toBeNull();
    expect(p2.amountCents).toBe(0);
    expect(p2.pricingStatus).toBe("missing_price");
    expect(r.items.find((i) => i.productId === "p1")?.pricingStatus).toBe("quoted");
  });

  it("does not auto-fill cost as a price unless explicitly allowed", () => {
    const r = buildDraftItems([{ productId: "p1", qty: 2, unitPriceCents: null, productCostCents: 500 }]);
    expect(r.items[0].unitPriceCents).toBeNull();
    const r2 = buildDraftItems(
      [{ productId: "p1", qty: 2, unitPriceCents: null, productCostCents: 500 }],
      { allowCostFallback: true },
    );
    expect(r2.items[0].unitPriceCents).toBe(500);
    expect(r2.totalCents).toBe(1000);
  });

  it("pricingComplete is true when every item has a price", () => {
    const r = buildDraftItems([{ productId: "p1", qty: 2, unitPriceCents: 100 }]);
    expect(r.pricingComplete).toBe(true);
    expect(r.missingPriceCount).toBe(0);
  });
});

describe("buildDraftApprovalArgs — deterministic digest payload", () => {
  it("sorts items by productId so order changes do not change the payload", () => {
    const a = buildDraftApprovalArgs({
      draftId: "d1", supplierId: "s1", warehouseId: "w1", currency: "CNY", totalCents: 300,
      items: [
        { productId: "pB", qty: 1, unitPriceCents: 100 },
        { productId: "pA", qty: 2, unitPriceCents: 100 },
      ],
    });
    const b = buildDraftApprovalArgs({
      draftId: "d1", supplierId: "s1", warehouseId: "w1", currency: "CNY", totalCents: 300,
      items: [
        { productId: "pA", qty: 2, unitPriceCents: 100 },
        { productId: "pB", qty: 1, unitPriceCents: 100 },
      ],
    });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.items[0].productId).toBe("pA");
  });

  it("includes the fields that must invalidate an approval when changed", () => {
    const args = buildDraftApprovalArgs({
      draftId: "d1", supplierId: "s1", warehouseId: "w1", currency: "CNY", totalCents: 300,
      items: [{ productId: "pA", qty: 2, unitPriceCents: 150 }],
    });
    expect(args).toHaveProperty("draftId");
    expect(args).toHaveProperty("supplierId");
    expect(args).toHaveProperty("warehouseId");
    expect(args).toHaveProperty("currency");
    expect(args).toHaveProperty("totalCents");
    expect(args.items[0]).toHaveProperty("qty");
    expect(args.items[0]).toHaveProperty("unitPriceCents");
  });
});

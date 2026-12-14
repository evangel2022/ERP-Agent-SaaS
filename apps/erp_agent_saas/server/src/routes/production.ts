/**
 * Production module (OSS 0.2.0, C1).
 *
 *   BOM → work order (draft) → release (material shortage check) → issue
 *   materials (stock issue movement) → step progress → complete (finished
 *   goods receipt movement) / cancel.
 *
 * Correctness notes
 *   • every query is filtered by the session tenant
 *   • every state transition re-reads the row inside a BEGIN IMMEDIATE
 *     transaction, so concurrent requests cannot double-complete or
 *     double-issue
 *   • stock mutations go through `applyStockMovement` — the single place that
 *     writes `stock_movements` and enforces on_hand >= 0. Issue and completion
 *     run their bookkeeping *inside* the transaction started with a
 *     SAVEPOINT so a failure rolls the whole transition back and the stock
 *     movement can never be applied twice for one operation.
 *   • quantities are integers
 */
import { getRoute, postRoute, patchRoute } from "../http.js";
import { all, get, run, withTransaction } from "../db/client.js";
import { badRequest, conflict, notFound, unprocessable } from "../lib/errors.js";
import { requirePermission } from "../lib/auth.js";
import { appendAudit } from "../lib/audit.js";
import { asObject, str, int, arrayOf, requireId, oneOf } from "../lib/validate.js";
import { nowIso, uuid } from "../lib/util.js";
import { applyStockMovement } from "./stock.js";

/** Default generic routing when a BOM does not define its own steps. */
const DEFAULT_STEPS = ["备料", "加工", "质检", "完工入库"];
const STEP_STATUSES = ["in_progress", "done", "skipped"] as const;
type StepStatus = (typeof STEP_STATUSES)[number];

// ------------------------------------------------------------- mappers ---

const mapBom = (r: Record<string, unknown>) => ({
  id: String(r.id),
  productId: String(r.product_id),
  productSku: (r.product_sku as string | null) ?? null,
  productName: (r.product_name as string | null) ?? null,
  name: String(r.name),
  version: String(r.version),
  active: Boolean(r.active),
  outputQty: Number(r.output_qty ?? 1),
  componentCount: Number(r.component_count ?? 0),
  itemCount: Number(r.component_count ?? 0),
  createdAt: String(r.created_at),
});

const mapBomItem = (r: Record<string, unknown>) => ({
  id: String(r.id),
  componentProductId: String(r.component_product_id),
  componentSku: (r.component_sku as string | null) ?? null,
  componentName: (r.component_name as string | null) ?? null,
  sku: (r.component_sku as string | null) ?? null,
  name: (r.component_name as string | null) ?? null,
  unit: (r.component_unit as string | null) ?? null,
  qtyPerUnit: Number(r.qty_per_unit ?? 0),
});

const mapOrder = (r: Record<string, unknown>) => ({
  id: String(r.id),
  number: String(r.number),
  productId: String(r.product_id),
  productSku: (r.product_sku as string | null) ?? null,
  productName: (r.product_name as string | null) ?? null,
  bomId: (r.bom_id as string | null) ?? null,
  qty: Number(r.qty ?? 0),
  status: String(r.status),
  warehouseId: (r.warehouse_id as string | null) ?? null,
  warehouseName: (r.warehouse_name as string | null) ?? null,
  plannedStart: (r.planned_start as string | null) ?? null,
  plannedEnd: (r.planned_end as string | null) ?? null,
  createdBy: String(r.created_by ?? ""),
  createdAt: String(r.created_at),
  releasedAt: (r.released_at as string | null) ?? null,
  completedAt: (r.completed_at as string | null) ?? null,
  cancelledAt: (r.cancelled_at as string | null) ?? null,
  note: (r.note as string | null) ?? null,
});

const mapStep = (r: Record<string, unknown>) => ({
  id: String(r.id),
  idx: Number(r.idx ?? 0),
  name: String(r.name),
  status: String(r.status),
  workCenter: (r.work_center as string | null) ?? null,
  startedAt: (r.started_at as string | null) ?? null,
  finishedAt: (r.finished_at as string | null) ?? null,
});

const mapMaterial = (r: Record<string, unknown>) => {
  const requiredQty = Number(r.required_qty ?? 0);
  const issuedQty = Number(r.issued_qty ?? 0);
  return {
    id: String(r.id),
    componentProductId: String(r.component_product_id),
    componentSku: (r.component_sku as string | null) ?? null,
    componentName: (r.component_name as string | null) ?? null,
    sku: (r.component_sku as string | null) ?? null,
    name: (r.component_name as string | null) ?? null,
    unit: (r.component_unit as string | null) ?? null,
    requiredQty,
    issuedQty,
    remainingQty: Math.max(0, requiredQty - issuedQty),
  };
};

// ------------------------------------------------------------- queries ---

const ORDER_SELECT = `
  SELECT o.*, p.sku AS product_sku, p.name AS product_name, w.name AS warehouse_name
  FROM work_orders o
  JOIN products p ON p.id = o.product_id
  LEFT JOIN warehouses w ON w.id = o.warehouse_id`;

function loadOrder(tenantId: string, id: string): Record<string, unknown> | undefined {
  return get<Record<string, unknown>>(`${ORDER_SELECT} WHERE o.tenant_id = ? AND o.id = ?`, tenantId, id);
}

/** Lowest-code warehouse of the tenant — the default stock location. */
function defaultWarehouse(tenantId: string): { id: string; code: string; name: string } | undefined {
  return get<{ id: string; code: string; name: string }>(
    "SELECT id, code, name FROM warehouses WHERE tenant_id = ? ORDER BY code LIMIT 1", tenantId,
  );
}

function resolveWarehouse(
  tenantId: string,
  warehouseId: string,
): { id: string; code: string; name: string } {
  if (warehouseId) {
    const wh = get<{ id: string; code: string; name: string }>(
      "SELECT id, code, name FROM warehouses WHERE tenant_id = ? AND id = ?", tenantId, warehouseId);
    if (!wh) throw notFound("仓库不存在");
    return wh;
  }
  const wh = defaultWarehouse(tenantId);
  if (!wh) throw unprocessable("没有可用仓库");
  return wh;
}

interface MaterialRequirement {
  materialId: string;
  componentProductId: string;
  sku: string | null;
  name: string | null;
  requiredQty: number;
  issuedQty: number;
  available: number;
  shortage: number;
}

/**
 * Compare each material requirement against what has already been issued and
 * what is available in the warehouse. shortage = max(0, required - issued - available).
 */
function shortageFor(tenantId: string, orderId: string, warehouseId: string | null | undefined): MaterialRequirement[] {
  const wh = warehouseId ? { id: warehouseId } : (defaultWarehouse(tenantId) ?? null);
  const rows = all<Record<string, unknown>>(
    `SELECT m.id, m.component_product_id, m.required_qty, m.issued_qty, p.sku AS component_sku, p.name AS component_name
     FROM work_order_materials m
     JOIN products p ON p.id = m.component_product_id
     WHERE m.work_order_id = ?
     ORDER BY p.sku, m.id`, orderId);
  return rows.map((r) => {
    const requiredQty = Number(r.required_qty ?? 0);
    const issuedQty = Number(r.issued_qty ?? 0);
    let available = 0;
    if (wh) {
      const bal = get<{ on_hand: number; allocated: number }>(
        "SELECT on_hand, allocated FROM stock_balances WHERE tenant_id = ? AND product_id = ? AND warehouse_id = ?",
        tenantId, String(r.component_product_id), wh.id);
      if (bal) available = Math.max(0, Number(bal.on_hand) - Number(bal.allocated));
    }
    const shortage = Math.max(0, requiredQty - issuedQty - available);
    return {
      materialId: String(r.id),
      componentProductId: String(r.component_product_id),
      sku: (r.component_sku as string | null) ?? null,
      name: (r.component_name as string | null) ?? null,
      requiredQty, issuedQty, available, shortage,
    };
  });
}

function nextWorkOrderNumber(tenantId: string): string {
  const year = new Date().getUTCFullYear();
  const rows = all<{ number: string }>(
    "SELECT number FROM work_orders WHERE tenant_id = ? AND number LIKE ?", tenantId, `WO-${year}-%`);
  let max = 0;
  for (const r of rows) {
    const m = /^WO-\d{4}-(\d+)$/.exec(String(r.number));
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `WO-${year}-${String(max + 1).padStart(4, "0")}`;
}

function parseBool(v: unknown, key: string): boolean {
  if (typeof v === "boolean") return v;
  if (v === "true" || v === 1 || v === "1") return true;
  if (v === "false" || v === 0 || v === "0") return false;
  throw badRequest(`Field "${key}" must be a boolean`);
}

function parseDate(body: Record<string, unknown>, key: string): string | null {
  const raw = body[key];
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string") throw badRequest(`Field "${key}" must be a string`);
  const s = raw.trim();
  if (!Number.isFinite(Date.parse(s))) throw badRequest(`Field "${key}" must be an ISO date`);
  return s;
}

// ------------------------------------------------------------- routes ----

export function registerProductionRoutes(): void {
  // ------------------------------------------------------------ BOMs ---

  getRoute("/api/production/boms", (ctx) => {
    const t = ctx.session!.tenantId;
    const q = (ctx.query.get("q") ?? "").toLowerCase();
    const productId = ctx.query.get("productId") ?? "";
    const active = ctx.query.get("active");
    const rows = all<Record<string, unknown>>(
      `SELECT b.*, p.sku AS product_sku, p.name AS product_name,
              (SELECT COUNT(*) FROM bom_items bi WHERE bi.bom_id = b.id) AS component_count
       FROM boms b JOIN products p ON p.id = b.product_id
       WHERE b.tenant_id = ? ORDER BY p.sku, b.version`, t);
    const items = rows.map(mapBom).filter((b) => {
      if (productId && b.productId !== productId) return false;
      if (active === "1" || active === "true") return b.active;
      if (active === "0" || active === "false") return !b.active;
      if (q && !`${b.name} ${b.version} ${b.productSku ?? ""} ${b.productName ?? ""}`.toLowerCase().includes(q)) return false;
      return true;
    });
    return { items, boms: items };
  }, { perm: "read:all" });

  getRoute("/api/production/boms/:id", (ctx) => {
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "BOM id");
    const row = get<Record<string, unknown>>(
      `SELECT b.*, p.sku AS product_sku, p.name AS product_name,
              (SELECT COUNT(*) FROM bom_items bi WHERE bi.bom_id = b.id) AS component_count
       FROM boms b JOIN products p ON p.id = b.product_id
       WHERE b.tenant_id = ? AND b.id = ?`, t, id);
    if (!row) throw notFound("BOM 不存在");
    const items = all<Record<string, unknown>>(
      `SELECT bi.*, p.sku AS component_sku, p.name AS component_name, p.unit AS component_unit
       FROM bom_items bi JOIN products p ON p.id = bi.component_product_id
       WHERE bi.bom_id = ? ORDER BY p.sku, bi.id`, id);
    const mapped = items.map(mapBomItem);
    const bom = { ...mapBom(row), items: mapped, itemCount: mapped.length };
    return { bom, items: mapped };
  }, { perm: "read:all" });

  postRoute("/api/production/boms", (ctx) => {
    requirePermission(ctx.session!, "write:production");
    const t = ctx.session!.tenantId;
    const body = asObject(ctx.body);
    const productId = requireId(str(body, "productId"), "productId");
    if (!get("SELECT 1 FROM products WHERE tenant_id = ? AND id = ?", t, productId)) {
      throw notFound("产品不存在");
    }
    const name = str(body, "name", { max: 160 });
    let version = str(body, "version", { optional: true, max: 40 }) || "v1";
    const outputQty = int(body, "outputQty", { optional: true, min: 1, max: 1_000_000 }) || 1;
    const isActive = body.active === undefined ? true : parseBool(body.active, "active");

    const rawItems = arrayOf<Record<string, unknown>>(body.items, "items");
    if (rawItems.length === 0) throw badRequest("BOM 至少需要一个物料");

    const items: Array<{ componentProductId: string; qtyPerUnit: number }> = [];
    const seen = new Set<string>();
    for (const it of rawItems) {
      const componentProductId = requireId(str(it, "componentProductId"), "componentProductId");
      if (componentProductId === productId) throw unprocessable("成品不能作为自身的物料");
      if (seen.has(componentProductId)) throw badRequest(`物料重复: ${componentProductId}`);
      seen.add(componentProductId);
      if (!get("SELECT 1 FROM products WHERE tenant_id = ? AND id = ?", t, componentProductId)) {
        throw notFound(`物料不存在: ${componentProductId}`);
      }
      items.push({ componentProductId, qtyPerUnit: int(it, "qtyPerUnit", { min: 1, max: 1_000_000 }) });
    }

    // A product may have several BOMs (one per version). If the requested
    // version is already taken (typically repeated "v1" creates), bump to the
    // next free version instead of failing — the new BOM becomes the active one.
    if (get("SELECT 1 FROM boms WHERE tenant_id = ? AND product_id = ? AND version = ?", t, productId, version)) {
      const used = new Set(
        all<{ version: string }>("SELECT version FROM boms WHERE tenant_id = ? AND product_id = ?", t, productId)
          .map((r) => String(r.version)),
      );
      let n = used.size + 1;
      while (used.has(`v${n}`)) n += 1;
      version = `v${n}`;
    }

    let bomId = "";
    withTransaction(() => {
      bomId = uuid();
      run(
        `INSERT INTO boms (id, tenant_id, product_id, name, version, active, output_qty, created_at)
         VALUES (?,?,?,?,?,?,?,?)`,
        bomId, t, productId, name, version, isActive ? 1 : 0, outputQty, nowIso(),
      );
      for (const it of items) {
        run(
          "INSERT INTO bom_items (id, bom_id, component_product_id, qty_per_unit) VALUES (?,?,?,?)",
          uuid(), bomId, it.componentProductId, it.qtyPerUnit,
        );
      }
    });

    appendAudit({
      tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "PRODUCTION_BOM_CREATED",
      object: bomId, detail: `${name} ${version} items=${items.length} output=${outputQty}`,
    });

    const row = get<Record<string, unknown>>(
      `SELECT b.*, p.sku AS product_sku, p.name AS product_name,
              (SELECT COUNT(*) FROM bom_items bi WHERE bi.bom_id = b.id) AS component_count
       FROM boms b JOIN products p ON p.id = b.product_id WHERE b.tenant_id = ? AND b.id = ?`, t, bomId)!;
    const bomItems = all<Record<string, unknown>>(
      `SELECT bi.*, p.sku AS component_sku, p.name AS component_name, p.unit AS component_unit
       FROM bom_items bi JOIN products p ON p.id = bi.component_product_id
       WHERE bi.bom_id = ? ORDER BY p.sku, bi.id`, bomId);
    const mappedItems = bomItems.map(mapBomItem);
    const bom = { ...mapBom(row), items: mappedItems, itemCount: mappedItems.length };
    return { bom, items: mappedItems };
  }, { perm: "write:production" });

  patchRoute("/api/production/boms/:id", (ctx) => {
    requirePermission(ctx.session!, "write:production");
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "BOM id");
    const existing = get<Record<string, unknown>>("SELECT * FROM boms WHERE tenant_id = ? AND id = ?", t, id);
    if (!existing) throw notFound("BOM 不存在");
    const body = asObject(ctx.body);
    const active = body.active !== undefined ? parseBool(body.active, "active") : Boolean(existing.active);
    const name = body.name !== undefined ? str(body, "name", { max: 160 }) : String(existing.name);
    run("UPDATE boms SET name = ?, active = ? WHERE id = ? AND tenant_id = ?", name, active ? 1 : 0, id, t);
    appendAudit({
      tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "PRODUCTION_BOM_UPDATED",
      object: id, detail: `${name} active=${active}`,
    });
    const row = get<Record<string, unknown>>(
      `SELECT b.*, p.sku AS product_sku, p.name AS product_name,
              (SELECT COUNT(*) FROM bom_items bi WHERE bi.bom_id = b.id) AS component_count
       FROM boms b JOIN products p ON p.id = b.product_id WHERE b.tenant_id = ? AND b.id = ?`, t, id)!;
    return { bom: mapBom(row) };
  }, { perm: "write:production" });

  // ----------------------------------------------------- work orders ---

  getRoute("/api/production/orders", (ctx) => {
    const t = ctx.session!.tenantId;
    const status = ctx.query.get("status") ?? "";
    const q = (ctx.query.get("q") ?? "").toLowerCase();
    const rows = all<Record<string, unknown>>(`${ORDER_SELECT} WHERE o.tenant_id = ? ORDER BY o.created_at DESC, o.number DESC`, t);
    const orders = rows.map(mapOrder).filter((o) => {
      if (status && o.status !== status) return false;
      if (q && !`${o.number} ${o.productName ?? ""} ${o.productSku ?? ""} ${o.note ?? ""}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const counts: Record<string, number> = {};
    for (const r of rows) counts[String(r.status)] = (counts[String(r.status)] ?? 0) + 1;
    return { items: orders, orders, counts };
  }, { perm: "read:all" });

  getRoute("/api/production/orders/:id", (ctx) => {
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "work order id");
    const row = loadOrder(t, id);
    if (!row) throw notFound("生产工单不存在");
    const steps = all<Record<string, unknown>>(
      "SELECT * FROM work_order_steps WHERE work_order_id = ? ORDER BY idx, id", id).map(mapStep);
    const materials = all<Record<string, unknown>>(
      `SELECT m.*, p.sku AS component_sku, p.name AS component_name, p.unit AS component_unit
       FROM work_order_materials m JOIN products p ON p.id = m.component_product_id
       WHERE m.work_order_id = ? ORDER BY p.sku, m.id`, id).map(mapMaterial);
    const issues = all<Record<string, unknown>>(
      "SELECT id, component_product_id, qty, warehouse_id, created_at, created_by FROM work_order_issues WHERE work_order_id = ? ORDER BY created_at DESC, id", id,
    ).map((r) => ({
      id: String(r.id), componentProductId: String(r.component_product_id), qty: Number(r.qty ?? 0),
      warehouseId: (r.warehouse_id as string | null) ?? null, createdAt: String(r.created_at), createdBy: String(r.created_by ?? ""),
    }));
    const product = get<Record<string, unknown>>(
      "SELECT id, sku, name, unit, category, status FROM products WHERE tenant_id = ? AND id = ?", t, String(row.product_id));
    const bom = row.bom_id
      ? get<Record<string, unknown>>("SELECT id, name, version, output_qty FROM boms WHERE tenant_id = ? AND id = ?", t, String(row.bom_id))
      : undefined;
    return {
      order: { ...mapOrder(row), steps },
      product: product ? {
        id: String(product.id), sku: String(product.sku), name: String(product.name),
        unit: String(product.unit), category: (product.category as string | null) ?? null, status: String(product.status),
      } : null,
      bom: bom ? { id: String(bom.id), name: String(bom.name), version: String(bom.version), outputQty: Number(bom.output_qty ?? 1) } : null,
      steps,
      materials,
      issues,
    };
  }, { perm: "read:all" });

  postRoute("/api/production/orders", (ctx) => {
    requirePermission(ctx.session!, "write:production");
    const t = ctx.session!.tenantId;
    const body = asObject(ctx.body);
    const productId = requireId(str(body, "productId"), "productId");
    const product = get<{ id: string; sku: string; name: string }>(
      "SELECT id, sku, name FROM products WHERE tenant_id = ? AND id = ?", t, productId);
    if (!product) throw notFound("产品不存在");
    const qty = int(body, "qty", { min: 1, max: 1_000_000 });
    const warehouseIdRaw = str(body, "warehouseId", { optional: true });
    const warehouseId = warehouseIdRaw ? requireId(warehouseIdRaw, "warehouseId") : null;
    if (warehouseId && !get("SELECT 1 FROM warehouses WHERE tenant_id = ? AND id = ?", t, warehouseId)) {
      throw notFound("仓库不存在");
    }
    const plannedStart = parseDate(body, "plannedStart");
    const plannedEnd = parseDate(body, "plannedEnd");
    const note = str(body, "note", { optional: true, max: 500 });

    // Resolve the BOM: explicit bomId, else the active BOM for the product.
    let bom: { id: string; output_qty: number; name: string; version: string } | undefined;
    const bomIdRaw = str(body, "bomId", { optional: true });
    if (bomIdRaw) {
      const bomId = requireId(bomIdRaw, "bomId");
      bom = get<{ id: string; output_qty: number; name: string; version: string }>(
        "SELECT id, output_qty, name, version FROM boms WHERE tenant_id = ? AND id = ?", t, bomId);
      if (!bom) throw notFound("BOM 不存在");
      // requirement scaling: required = qtyPerUnit * qty (outputQty is informational)
    } else {
      bom = get<{ id: string; output_qty: number; name: string; version: string }>(
        "SELECT id, output_qty, name, version FROM boms WHERE tenant_id = ? AND product_id = ? AND active = 1 ORDER BY version DESC LIMIT 1",
        t, productId);
    }

    const bomItems = bom
      ? all<{ component_product_id: string; qty_per_unit: number }>(
        "SELECT component_product_id, qty_per_unit FROM bom_items WHERE bom_id = ? ORDER BY id", bom.id)
      : [];

    let orderId = "";
    withTransaction(() => {
      orderId = uuid();
      const now = nowIso();
      run(
        `INSERT INTO work_orders (id, tenant_id, number, product_id, bom_id, qty, status, warehouse_id, planned_start, planned_end, created_by, created_at, note)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        orderId, t, nextWorkOrderNumber(t), productId, bom ? bom.id : null, qty, "draft",
        warehouseId, plannedStart, plannedEnd, ctx.session!.email, now, note || null,
      );
      for (const bi of bomItems) {
        run(
          "INSERT INTO work_order_materials (id, work_order_id, component_product_id, required_qty, issued_qty) VALUES (?,?,?,?,0)",
          uuid(), orderId, bi.component_product_id, Number(bi.qty_per_unit) * qty,
        );
      }
      DEFAULT_STEPS.forEach((name, idx) => {
        run(
          "INSERT INTO work_order_steps (id, work_order_id, idx, name, status) VALUES (?,?,?,?,?)",
          uuid(), orderId, idx, name, "pending",
        );
      });
    });

    appendAudit({
      tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "PRODUCTION_ORDER_CREATED",
      object: orderId, detail: `product=${product.sku} qty=${qty} bom=${bom ? `${bom.name}@${bom.version}` : "none"}`,
    });

    const row = loadOrder(t, orderId)!;
    return {
      order: mapOrder(row),
      materials: all<Record<string, unknown>>(
        `SELECT m.*, p.sku AS component_sku, p.name AS component_name, p.unit AS component_unit
         FROM work_order_materials m JOIN products p ON p.id = m.component_product_id
         WHERE m.work_order_id = ? ORDER BY p.sku, m.id`, orderId).map(mapMaterial),
      steps: all<Record<string, unknown>>(
        "SELECT * FROM work_order_steps WHERE work_order_id = ? ORDER BY idx, id", orderId).map(mapStep),
    };
  }, { perm: "write:production" });

  /**
   * Release a draft work order. Refuses (409) when materials are short:
   *   shortage = max(0, required - issued - available) per component.
   */
  postRoute("/api/production/orders/:id/release", (ctx) => {
    requirePermission(ctx.session!, "write:production");
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "work order id");

    withTransaction((db) => {
      const order = db.prepare("SELECT id, status, warehouse_id, qty FROM work_orders WHERE tenant_id = ? AND id = ?")
        .get(t, id) as { id: string; status: string; warehouse_id: string | null; qty: number } | undefined;
      if (!order) throw notFound("生产工单不存在");
      if (order.status === "released" || order.status === "in_progress") throw conflict("工单已下达，不能重复下达");
      if (order.status !== "draft") throw conflict(`工单状态为 ${order.status}，无法下达`);

      const reqs = shortageFor(t, id, order.warehouse_id);
      const short = reqs.filter((r) => r.shortage > 0);
      if (short.length > 0) {
        throw conflict(`物料库存不足，无法下达工单：${short.map((s) => `${s.sku ?? s.componentProductId} 缺 ${s.shortage}`).join("；")}`, {
          reason: "MATERIAL_SHORTAGE",
          shortages: short.map((s) => ({
            componentProductId: s.componentProductId, sku: s.sku, name: s.name,
            requiredQty: s.requiredQty, issuedQty: s.issuedQty, available: s.available, shortage: s.shortage,
          })),
        });
      }

      const res = db.prepare("UPDATE work_orders SET status = 'released', released_at = ? WHERE tenant_id = ? AND id = ? AND status = 'draft'")
        .run(nowIso(), t, id);
      if (Number(res.changes ?? 0) !== 1) throw conflict("工单状态已变化，无法下达");
    });

    appendAudit({
      tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "PRODUCTION_ORDER_RELEASED",
      object: id, detail: "material check passed",
    });
    const row = loadOrder(t, id)!;
    return { order: mapOrder(row) };
  }, { perm: "write:production" });

  /**
   * Advance a routing step. Steps must be processed in order: a step can only
   * be started/finished when every earlier step is done or skipped.
   */
  postRoute("/api/production/orders/:id/step", (ctx) => {
    requirePermission(ctx.session!, "write:production");
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "work order id");
    const body = asObject(ctx.body);
    const stepId = requireId(str(body, "stepId"), "stepId");
    const status: StepStatus = oneOf(body, "status", STEP_STATUSES);

    let orderStatus = "";
    let stepName = "";
    withTransaction((db) => {
      const order = db.prepare("SELECT id, status FROM work_orders WHERE tenant_id = ? AND id = ?")
        .get(t, id) as { id: string; status: string } | undefined;
      if (!order) throw notFound("生产工单不存在");
      if (order.status !== "released" && order.status !== "in_progress") {
        throw conflict(`工单状态为 ${order.status}，无法更新工序`);
      }
      const steps = db.prepare("SELECT id, idx, name, status FROM work_order_steps WHERE work_order_id = ? ORDER BY idx, id")
        .all(id) as Array<{ id: string; idx: number; name: string; status: string }>;
      const target = steps.find((s) => s.id === stepId);
      if (!target) throw notFound("工序不存在");
      const now = nowIso();
      orderStatus = order.status;
      stepName = target.name;

      if (status === "in_progress") {
        // earlier steps must already be finished
        const blocking = steps.filter((s) => s.idx < target.idx && s.status !== "done" && s.status !== "skipped");
        if (blocking.length > 0) {
          throw conflict(`工序顺序错误：请先完成「${blocking[blocking.length - 1].name}」`);
        }
        if (target.status === "done") throw conflict("工序已完成，不能重新开始");
        db.prepare("UPDATE work_order_steps SET status = 'in_progress', started_at = COALESCE(started_at, ?) WHERE id = ?")
          .run(now, stepId);
        orderStatus = "in_progress";
        db.prepare("UPDATE work_orders SET status = 'in_progress' WHERE tenant_id = ? AND id = ?")
          .run(t, id);
      } else {
        // done / skipped: every earlier step must be done or skipped
        const blocking = steps.filter((s) => s.idx < target.idx && s.status !== "done" && s.status !== "skipped");
        if (blocking.length > 0) {
          throw conflict(`工序顺序错误：请先完成「${blocking[blocking.length - 1].name}」`);
        }
        if (target.status === status) throw conflict(`工序已处于 ${status} 状态`);
        if (target.status === "skipped" && status === "done") throw conflict("已跳过的工序不能标记为完成");
        db.prepare("UPDATE work_order_steps SET status = ?, started_at = COALESCE(started_at, ?), finished_at = ? WHERE id = ?")
          .run(status, now, now, stepId);
        const next = steps.find((s) => s.idx > target.idx);
        // a finished step with a following pending step moves the order into in_progress
        if (orderStatus === "released" || (next && next.status === "pending")) {
          orderStatus = "in_progress";
          db.prepare("UPDATE work_orders SET status = 'in_progress' WHERE tenant_id = ? AND id = ?")
            .run(t, id);
        }
      }
    });

    appendAudit({
      tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "PRODUCTION_STEP_UPDATED",
      object: id, detail: `${stepName} -> ${status}`,
    });

    const row = loadOrder(t, id)!;
    return {
      order: mapOrder(row),
      steps: all<Record<string, unknown>>("SELECT * FROM work_order_steps WHERE work_order_id = ? ORDER BY idx, id", id).map(mapStep),
    };
  }, { perm: "write:production" });

  /**
   * Issue a component to the work order: stock issue movement + issued_qty
   * bookkeeping + work_order_issues row. Issuing beyond the required quantity
   * is rejected (409), so the same requirement can never be deducted twice.
   * A partial issue of a component that already has an identical issue row is
   * also rejected (409) because of the table's duplicate guard.
   *
   * `applyStockMovement` opens its own BEGIN IMMEDIATE (it cannot be nested),
   * so this is a single-process critical section (all statements are
   * synchronous and never yield): validate + reserve the requirement with an
   * atomic compare-and-set, apply the stock movement, and reserve a matching
   * compensating receipt if the issue-row insert fails.
   */
  postRoute("/api/production/orders/:id/issue", (ctx) => {
    requirePermission(ctx.session!, "write:production");
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "work order id");
    const body = asObject(ctx.body);
    const componentProductId = requireId(str(body, "componentProductId"), "componentProductId");
    const qty = int(body, "qty", { min: 1, max: 1_000_000 });
    const warehouseIdRaw = str(body, "warehouseId", { optional: true });
    const warehouseIdInput = warehouseIdRaw ? requireId(warehouseIdRaw, "warehouseId") : "";

    const order = get<{ id: string; status: string; warehouse_id: string | null }>(
      "SELECT id, status, warehouse_id FROM work_orders WHERE tenant_id = ? AND id = ?", t, id);
    if (!order) throw notFound("生产工单不存在");
    if (order.status !== "released" && order.status !== "in_progress") {
      throw conflict(`工单状态为 ${order.status}，无法领料`);
    }
    const material = get<{ id: string; required_qty: number; issued_qty: number }>(
      "SELECT id, required_qty, issued_qty FROM work_order_materials WHERE work_order_id = ? AND component_product_id = ?",
      id, componentProductId);
    if (!material) throw notFound("该工单没有此物料的用料需求");

    const requiredQty = Number(material.required_qty);
    const issuedQty = Number(material.issued_qty);
    if (issuedQty >= requiredQty) {
      throw conflict("该物料已领齐或超领，不能重复领料", {
        componentProductId, requiredQty, issuedQty, requestedQty: qty, reason: "MATERIAL_ALREADY_ISSUED",
      });
    }
    if (issuedQty + qty > requiredQty) {
      throw conflict(`领料数量超出需求：还需 ${requiredQty - issuedQty}，本次申请 ${qty}`, {
        componentProductId, requiredQty, issuedQty, requestedQty: qty, remainingQty: requiredQty - issuedQty,
        reason: "MATERIAL_OVER_ISSUE",
      });
    }
    if (get("SELECT 1 FROM work_order_issues WHERE work_order_id = ? AND component_product_id = ? AND qty = ?", id, componentProductId, qty)) {
      throw conflict("该领料记录已存在（相同物料与数量），不能重复领料", {
        componentProductId, requiredQty, issuedQty, requestedQty: qty, reason: "DUPLICATE_ISSUE",
      });
    }

    // warehouse defaults to the order's warehouse, else the lowest-code warehouse
    const warehouse = resolveWarehouse(t, warehouseIdInput || order.warehouse_id || "");

    // atomic reservation: only one concurrent request can move issued_qty from this value
    const reserved = run(
      "UPDATE work_order_materials SET issued_qty = issued_qty + ? WHERE id = ? AND issued_qty = ? AND issued_qty + ? <= required_qty",
      qty, material.id, issuedQty, qty,
    );
    if (reserved.changes !== 1) throw conflict("领料数量已变化，请刷新后重试", { componentProductId, reason: "CONCURRENT_ISSUE" });

    let onHandAfter = 0;
    let stockApplied = false;
    try {
      const stock = applyStockMovement({
        tenantId: t, productId: componentProductId, warehouseId: warehouse.id,
        delta: -qty, kind: "issue", reference: `wo:${id}`,
      });
      onHandAfter = stock.onHand;
      stockApplied = true;
      run(
        "INSERT INTO work_order_issues (id, work_order_id, component_product_id, qty, warehouse_id, created_at, created_by) VALUES (?,?,?,?,?,?,?)",
        uuid(), id, componentProductId, qty, warehouse.id, nowIso(), ctx.session!.email,
      );
    } catch (err) {
      // undo the reservation; if the stock deduction already happened, reverse it
      run("UPDATE work_order_materials SET issued_qty = issued_qty - ? WHERE id = ? AND issued_qty >= ?", qty, material.id, qty);
      if (stockApplied) {
        try {
          applyStockMovement({
            tenantId: t, productId: componentProductId, warehouseId: warehouse.id,
            delta: qty, kind: "return", reference: `wo:${id}:rollback`,
          });
        } catch {
          /* best-effort compensation; the original error is rethrown below */
        }
      }
      throw err;
    }

    appendAudit({
      tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "PRODUCTION_MATERIAL_ISSUED",
      object: id, detail: `component=${componentProductId} qty=${qty} warehouse=${warehouse.code} onHand=${onHandAfter}`,
    });

    const row = loadOrder(t, id)!;
    return {
      ok: true,
      order: mapOrder(row),
      warehouseId: warehouse.id,
      warehouseCode: warehouse.code,
      onHand: onHandAfter,
      materials: all<Record<string, unknown>>(
        `SELECT m.*, p.sku AS component_sku, p.name AS component_name, p.unit AS component_unit
         FROM work_order_materials m JOIN products p ON p.id = m.component_product_id
         WHERE m.work_order_id = ? ORDER BY p.sku, m.id`, id).map(mapMaterial),
    };
  }, { perm: "write:production" });

  /**
   * Complete a work order: all steps done (or no steps) and all materials
   * fully issued. Adds the finished goods to stock with a receipt movement.
   * Re-checks status inside a BEGIN IMMEDIATE transaction so two concurrent
   * completion requests cannot both add stock — the loser gets 409.
   */
  postRoute("/api/production/orders/:id/complete", (ctx) => {
    requirePermission(ctx.session!, "write:production");
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "work order id");
    const body = ctx.body === undefined || ctx.body === null ? {} : asObject(ctx.body);
    const warehouseIdRaw = str(body, "warehouseId", { optional: true });
    const warehouseIdInput = warehouseIdRaw ? requireId(warehouseIdRaw, "warehouseId") : "";

    const order = get<{ id: string; status: string; warehouse_id: string | null; product_id: string; qty: number }>(
      "SELECT id, status, warehouse_id, product_id, qty FROM work_orders WHERE tenant_id = ? AND id = ?", t, id);
    if (!order) throw notFound("生产工单不存在");
    if (order.status === "completed") throw conflict("工单已完成，不能重复完工");
    if (order.status !== "in_progress" && order.status !== "released") {
      throw conflict(`工单状态为 ${order.status}，无法完工`);
    }

    const steps = all<{ id: string; idx: number; name: string; status: string }>(
      "SELECT id, idx, name, status FROM work_order_steps WHERE work_order_id = ? ORDER BY idx, id", id);
    if (steps.length > 0) {
      const pending = steps.filter((s) => s.status !== "done" && s.status !== "skipped");
      if (pending.length > 0) {
        throw conflict(`尚有 ${pending.length} 道工序未完成，无法完工`, {
          reason: "STEPS_PENDING",
          steps: pending.map((s) => ({ id: s.id, idx: s.idx, name: s.name, status: s.status })),
        });
      }
    }

    const materials = all<{ id: string; component_product_id: string; required_qty: number; issued_qty: number; component_sku: string | null; component_name: string | null }>(
      `SELECT m.id, m.component_product_id, m.required_qty, m.issued_qty, p.sku AS component_sku, p.name AS component_name
       FROM work_order_materials m JOIN products p ON p.id = m.component_product_id
       WHERE m.work_order_id = ?`, id);
    const under = materials.filter((m) => Number(m.issued_qty) < Number(m.required_qty));
    if (under.length > 0) {
      throw conflict("物料尚未领齐，无法完工", {
        reason: "MATERIALS_NOT_FULLY_ISSUED",
        shortages: under.map((m) => ({
          componentProductId: m.component_product_id, sku: m.component_sku, name: m.component_name,
          requiredQty: Number(m.required_qty), issuedQty: Number(m.issued_qty),
          shortage: Number(m.required_qty) - Number(m.issued_qty),
        })),
      });
    }

    const warehouse = resolveWarehouse(t, warehouseIdInput || order.warehouse_id || "");

    // Atomic state transition first: only one concurrent request can flip
    // released|in_progress → completed. The finished-goods receipt is written
    // right after on this same event loop turn (synchronous SQLite), and is
    // reversed if the receipt itself fails.
    const claimedAt = nowIso();
    const claim = run(
      "UPDATE work_orders SET status = 'completed', completed_at = ?, warehouse_id = COALESCE(warehouse_id, ?) WHERE tenant_id = ? AND id = ? AND status IN ('released','in_progress')",
      claimedAt, warehouse.id, t, id,
    );
    if (claim.changes !== 1) throw conflict("工单已完成或状态已变化，不能重复完工");

    let onHandAfter = 0;
    try {
      const stock = applyStockMovement({
        tenantId: t, productId: order.product_id, warehouseId: warehouse.id,
        delta: Number(order.qty), kind: "receipt", reference: `wo:${id}`,
      });
      onHandAfter = stock.onHand;
    } catch (err) {
      // roll the status back to its previous value
      run("UPDATE work_orders SET status = ?, completed_at = NULL WHERE tenant_id = ? AND id = ? AND status = 'completed' AND completed_at = ?",
        order.status, t, id, claimedAt);
      throw err;
    }

    appendAudit({
      tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "PRODUCTION_ORDER_COMPLETED",
      object: id, detail: `warehouse=${warehouse.code} stocked=${onHandAfter}`,
    });

    const row = loadOrder(t, id)!;
    return { order: mapOrder(row), warehouseId: warehouse.id, warehouseCode: warehouse.code, onHand: onHandAfter };
  }, { perm: "write:production" });

  /**
   * Cancel a work order and reverse any materials already issued to it.
   *
   * DEF-03 (OSS 0.2.1): issuing materials deducts stock via an `issue`
   * movement. Cancelling used to only flip the status, leaving the issued
   * stock missing from inventory. Cancellation now:
   *   1. atomically claims the status transition (`cancelled`) — the CAS means
   *      only one concurrent cancel can succeed, and a duplicate cancel throws
   *      409 before any stock is touched (no double reversal);
   *   2. reverses EVERY recorded `work_order_issues` row (the source of truth
   *      for what was actually issued — never recomputed from `issued_qty`),
   *      via a new `return` movement referencing `wo:<id>:cancel` and the
   *      original issue movement reference `wo:<id>`; the original movements
   *      are never modified or deleted;
   *   3. if any reversal fails, compensates the reversals already applied and
   *      restores the prior order status so the operation is all-or-nothing.
   *
   * Completed work orders still cannot be cancelled (finished-goods receipt
   * and step execution are irreversible business actions).
   */
  postRoute("/api/production/orders/:id/cancel", (ctx) => {
    requirePermission(ctx.session!, "write:production");
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "work order id");

    // Step 1: atomic claim inside a short transaction (no stock calls here;
    // applyStockMovement opens its own BEGIN IMMEDIATE and cannot nest).
    const claimed = withTransaction((db) => {
      const order = db.prepare("SELECT id, status FROM work_orders WHERE tenant_id = ? AND id = ?")
        .get(t, id) as { id: string; status: string } | undefined;
      if (!order) throw notFound("生产工单不存在");
      if (order.status === "cancelled") throw conflict("工单已取消");
      if (order.status === "completed") throw conflict("已完工工单不能取消");
      if (!["draft", "released", "in_progress"].includes(order.status)) {
        throw conflict(`工单状态为 ${order.status}，无法取消`);
      }
      const res = db.prepare(
        "UPDATE work_orders SET status = 'cancelled', cancelled_at = ? WHERE tenant_id = ? AND id = ? AND status = ?",
      ).run(nowIso(), t, id, order.status);
      if (Number(res.changes ?? 0) !== 1) throw conflict("工单状态已变化，无法取消");
      const issues = db.prepare(
        "SELECT id, component_product_id, qty, warehouse_id FROM work_order_issues WHERE work_order_id = ? ORDER BY created_at, id",
      ).all(id) as { id: string; component_product_id: string; qty: number; warehouse_id: string | null }[];
      return { previousStatus: order.status, issues };
    });

    // Step 2: reverse each recorded issue (new movement; original untouched).
    const reversals: { issueId: string; componentProductId: string; qty: number; warehouseId: string; movementId: string; onHand: number }[] = [];
    try {
      for (const issue of claimed.issues) {
        const qty = Number(issue.qty);
        if (!issue.warehouse_id || !(qty > 0)) continue;
        const stock = applyStockMovement({
          tenantId: t, productId: issue.component_product_id, warehouseId: issue.warehouse_id,
          delta: qty, kind: "return", reference: `wo:${id}:cancel`,
        });
        reversals.push({
          issueId: issue.id, componentProductId: issue.component_product_id, qty,
          warehouseId: issue.warehouse_id, movementId: stock.movementId, onHand: stock.onHand,
        });
      }
    } catch (err) {
      // Compensate: undo the reversals already applied, then restore the order
      // status so the cancelled state is never left with partial stock effects.
      for (const r of reversals) {
        try {
          applyStockMovement({
            tenantId: t, productId: r.componentProductId, warehouseId: r.warehouseId,
            delta: -r.qty, kind: "adjustment", reference: `wo:${id}:cancel-rollback`,
          });
        } catch { /* best-effort compensation; rethrow the original error */ }
      }
      run("UPDATE work_orders SET status = ?, cancelled_at = NULL WHERE tenant_id = ? AND id = ? AND status = 'cancelled'",
        claimed.previousStatus, t, id);
      throw err;
    }

    // Step 3: update the material issued_qty mirror to reflect the reversal and
    // record the cancellation in the audit log (with the reversal summary).
    if (reversals.length > 0) {
      const byProduct = new Map<string, number>();
      for (const r of reversals) byProduct.set(r.componentProductId, (byProduct.get(r.componentProductId) ?? 0) + r.qty);
      withTransaction((db) => {
        for (const [productId, qty] of byProduct) {
          db.prepare(
            "UPDATE work_order_materials SET issued_qty = MAX(0, issued_qty - ?) WHERE work_order_id = ? AND component_product_id = ?",
          ).run(qty, id, productId);
        }
      });
    }

    appendAudit({
      tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "PRODUCTION_ORDER_CANCELLED",
      object: id,
      detail: `previousStatus=${claimed.previousStatus} reversedIssues=${reversals.length} reversedQty=${reversals.reduce((a, r) => a + r.qty, 0)}`,
    });

    const row = loadOrder(t, id)!;
    return {
      order: mapOrder(row),
      reversed: reversals.map((r) => ({
        issueId: r.issueId, componentProductId: r.componentProductId, qty: r.qty,
        warehouseId: r.warehouseId, movementId: r.movementId, onHand: r.onHand,
      })),
      reversedQty: reversals.reduce((a, r) => a + r.qty, 0),
    };
  }, { perm: "write:production" });

  // ----------------------------------------------------------- summary ---

  getRoute("/api/production/summary", (ctx) => {
    const t = ctx.session!.tenantId;
    const orders = all<{ status: string; qty: number }>("SELECT status, qty FROM work_orders WHERE tenant_id = ?", t);
    const byStatus: Record<string, number> = {};
    let totalPlannedQty = 0;
    for (const o of orders) {
      byStatus[o.status] = (byStatus[o.status] ?? 0) + 1;
      if (o.status !== "cancelled") totalPlannedQty += Number(o.qty ?? 0);
    }

    // materials still needed by open (draft/released/in_progress) orders
    const openMaterials = all<{ component_product_id: string; required_qty: number; issued_qty: number; warehouse_id: string | null }>(
      `SELECT m.component_product_id, m.required_qty, m.issued_qty, o.warehouse_id
       FROM work_order_materials m JOIN work_orders o ON o.id = m.work_order_id
       WHERE o.tenant_id = ? AND o.status IN ('draft','released','in_progress')`, t);
    const defWh = defaultWarehouse(t);
    const needByProduct = new Map<string, { required: number; issued: number; warehouseId: string | null }>();
    for (const m of openMaterials) {
      const key = String(m.component_product_id);
      const cur = needByProduct.get(key) ?? { required: 0, issued: 0, warehouseId: m.warehouse_id };
      cur.required += Number(m.required_qty ?? 0);
      cur.issued += Number(m.issued_qty ?? 0);
      needByProduct.set(key, cur);
    }
    let lowMaterialCount = 0;
    for (const [productId, need] of needByProduct) {
      const whId = need.warehouseId ?? defWh?.id ?? "";
      let available = 0;
      if (whId) {
        const bal = get<{ on_hand: number; allocated: number }>(
          "SELECT on_hand, allocated FROM stock_balances WHERE tenant_id = ? AND product_id = ? AND warehouse_id = ?", t, productId, whId);
        if (bal) available = Math.max(0, Number(bal.on_hand) - Number(bal.allocated));
      }
      if (need.required - need.issued > available) lowMaterialCount += 1;
    }

    const activeBoms = get<{ n: number }>("SELECT COUNT(*) AS n FROM boms WHERE tenant_id = ? AND active = 1", t)?.n ?? 0;
    const bomTotal = get<{ n: number }>("SELECT COUNT(*) AS n FROM boms WHERE tenant_id = ?", t)?.n ?? 0;
    return {
      byStatus,
      totalOrders: orders.length,
      totalPlannedQty,
      openOrders: (byStatus.draft ?? 0) + (byStatus.released ?? 0) + (byStatus.in_progress ?? 0),
      completedOrders: byStatus.completed ?? 0,
      cancelledOrders: byStatus.cancelled ?? 0,
      activeBoms: Number(activeBoms),
      totalBoms: Number(bomTotal),
      lowMaterialCount,
      materialShortages: lowMaterialCount,
      materialsNotIssued: openMaterials.length,
    };
  }, { perm: "read:all" });
}

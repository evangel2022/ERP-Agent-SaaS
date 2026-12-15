/**
 * OSS 0.3.0 — Purchase draft lifecycle.
 *
 * States:
 *   draft ──request_approval──▶ pending_approval ──approve──▶ approved ──execute──▶ executed
 *     │                              │                          │
 *     │                              └──reject──▶ rejected      └──cancel──▶ cancelled
 *     └──cancel──▶ cancelled
 *
 * A draft is an INTERNAL editable proposal. Executing an approved draft creates
 * a local purchase order with status='draft' (purchase_orders). It is NOT a
 * transmission to the supplier.
 *
 * Security invariants:
 *  - every query filters by tenant_id;
 *  - approval is bound to a deterministic digest of draft id + supplier +
 *    warehouse + currency + total + items(qty, unitPrice) -> any edit after
 *    approval changes the digest and the approval is rejected;
 *  - execution is idempotent (approval consumed once + status CAS + purchase
 *    draft linkage);
 *  - pricing is never fabricated: missing prices are marked and the draft is
 *    not approvable/executable until priced (or explicitly overridden).
 */
import { all, get, run, withTransaction } from "../db/client.js";
import { badRequest, conflict, notFound } from "../lib/errors.js";
import { appendAudit } from "../lib/audit.js";
import { nowIso, uuid, digestArgs } from "../lib/util.js";
import { createApproval, consumeApproval } from "../routes/approvals.js";
import { POLICY_REVISION } from "../agent/tools.js";
import { buildDraftApprovalArgs } from "./replenishment.js";

export type DraftStatus = "draft" | "pending_approval" | "approved" | "executed" | "rejected" | "cancelled";

export const DRAFT_TOOL = "purchasing.execute_purchase_draft";

export interface DraftItemRow {
  id: string;
  draftId: string;
  productId: string;
  sku?: string;
  productName?: string;
  qty: number;
  unitPriceCents: number | null;
  amountCents: number;
  pricingStatus: string;
  note?: string | null;
}

export interface DraftRow {
  id: string;
  tenantId: string;
  number: string;
  supplierId: string;
  supplierName?: string;
  warehouseId: string;
  warehouseCode?: string;
  status: DraftStatus;
  currency: string;
  totalCents: number;
  pricingComplete: number;
  note: string | null;
  idempotencyKey: string | null;
  approvalId: string | null;
  approvalDigest: string | null;
  purchaseOrderId: string | null;
  resultJson: string | null;
  error: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  executedAt: string | null;
  items?: DraftItemRow[];
}

export function loadDraft(tenantId: string, id: string): DraftRow | undefined {
  const r = get<Record<string, unknown>>(
    `SELECT d.*, s.name AS supplier_name, w.code AS warehouse_code
     FROM inventory_purchase_drafts d
     LEFT JOIN suppliers s ON s.id = d.supplier_id AND s.tenant_id = d.tenant_id
     LEFT JOIN warehouses w ON w.id = d.warehouse_id AND w.tenant_id = d.tenant_id
     WHERE d.tenant_id = ? AND d.id = ?`, tenantId, id);
  if (!r) return undefined;
  const items = all<Record<string, unknown>>(
    `SELECT i.*, p.sku, p.name AS product_name
     FROM inventory_purchase_draft_items i LEFT JOIN products p ON p.id = i.product_id
     WHERE i.draft_id = ? ORDER BY p.sku, i.id`, id);
  return {
    id: String(r.id), tenantId: String(r.tenant_id), number: String(r.number),
    supplierId: String(r.supplier_id), supplierName: r.supplier_name as string | undefined,
    warehouseId: String(r.warehouse_id), warehouseCode: r.warehouse_code as string | undefined,
    status: String(r.status) as DraftStatus,
    currency: String(r.currency), totalCents: Number(r.total_cents ?? 0),
    pricingComplete: Number(r.pricing_complete ?? 0),
    note: (r.note as string | null) ?? null,
    idempotencyKey: (r.idempotency_key as string | null) ?? null,
    approvalId: (r.approval_id as string | null) ?? null,
    approvalDigest: (r.approval_digest as string | null) ?? null,
    purchaseOrderId: (r.purchase_order_id as string | null) ?? null,
    resultJson: (r.result_json as string | null) ?? null,
    error: (r.error as string | null) ?? null,
    createdBy: String(r.created_by), createdAt: String(r.created_at),
    updatedAt: String(r.updated_at), executedAt: (r.executed_at as string | null) ?? null,
    items: items.map((i) => ({
      id: String(i.id), draftId: String(i.draft_id), productId: String(i.product_id),
      sku: i.sku as string | undefined, productName: i.product_name as string | undefined,
      qty: Number(i.qty), unitPriceCents: i.unit_price_cents === null || i.unit_price_cents === undefined ? null : Number(i.unit_price_cents),
      amountCents: Number(i.amount_cents ?? 0), pricingStatus: String(i.pricing_status ?? "quoted"),
      note: (i.note as string | null) ?? null,
    })),
  };
}

export interface CreateDraftInput {
  tenantId: string;
  actor: string;
  actorName?: string;
  supplierId: string;
  warehouseId: string;
  note?: string;
  idempotencyKey?: string;
  items: Array<{ productId: string; qty: number; unitPriceCents?: number | null; note?: string }>;
}

export interface CreateDraftResult {
  draft: DraftRow;
  created: boolean;
  duplicate?: boolean;
}

function nextDraftNumber(tenantId: string): string {
  // Use the highest existing sequence for the tenant so numbers never collide
  // (even if rows are created concurrently or the count is stale).
  const rows = all<{ number: string }>(
    "SELECT number FROM inventory_purchase_drafts WHERE tenant_id = ?", tenantId);
  let maxSeq = 0;
  for (const r of rows) {
    const m = /-(\d+)$/.exec(String(r.number));
    if (m) maxSeq = Math.max(maxSeq, Number(m[1]));
  }
  return `DRF-${new Date().getUTCFullYear()}-${String(maxSeq + 1).padStart(4, "0")}`;
}

export function createDraft(input: CreateDraftInput): CreateDraftResult {
  const t = input.tenantId;
  const idempotencyKey = input.idempotencyKey && input.idempotencyKey.trim() ? input.idempotencyKey.trim() : undefined;
  if (!input.items || input.items.length === 0) throw badRequest("采购草稿至少需要一行明细");

  // validations: supplier, warehouse, products, qty all belong to the tenant
  if (!get("SELECT 1 FROM suppliers WHERE tenant_id=? AND id=?", t, input.supplierId)) throw notFound("供应商不存在");
  if (!get("SELECT 1 FROM warehouses WHERE tenant_id=? AND id=?", t, input.warehouseId)) throw notFound("仓库不存在");
  for (const it of input.items) {
    if (!get("SELECT 1 FROM products WHERE tenant_id=? AND id=?", t, it.productId)) throw notFound(`产品不存在: ${it.productId}`);
    if (!Number.isInteger(it.qty) || it.qty <= 0) throw badRequest("采购数量必须为正整数");
    if (it.unitPriceCents !== null && it.unitPriceCents !== undefined && (!Number.isFinite(it.unitPriceCents) || it.unitPriceCents < 0)) {
      throw badRequest("单价不能为负");
    }
  }
  // reject duplicate product lines in one draft
  const seen = new Set<string>();
  for (const it of input.items) {
    if (seen.has(it.productId)) throw badRequest("同一采购草稿中不能重复添加同一产品");
    seen.add(it.productId);
  }

  // idempotency: existing draft for the same key is returned unchanged
  if (idempotencyKey) {
    const existing = get<{ id: string }>(
      "SELECT id FROM inventory_purchase_drafts WHERE tenant_id = ? AND idempotency_key = ?",
      t, idempotencyKey);
    if (existing) {
      const draft = loadDraft(t, existing.id)!;
      return { draft, created: false, duplicate: true };
    }
  }

  let draftId = "";
  try {
    withTransaction(() => {
      draftId = uuid();
      const now = nowIso();
      const number = nextDraftNumber(t);
      let totalCents = 0;
      let missing = 0;
      const rows: Array<{ id: string; productId: string; qty: number; price: number | null; amount: number; status: string; note: string | null }> = [];
      for (const it of input.items) {
        const price = typeof it.unitPriceCents === "number" ? Math.floor(it.unitPriceCents) : null;
        if (price === null) missing += 1;
        const amount = price === null ? 0 : price * it.qty;
        if (price !== null) totalCents += amount;
        rows.push({ id: uuid(), productId: it.productId, qty: it.qty, price, amount, status: price === null ? "missing_price" : "quoted", note: it.note ?? null });
      }
      run(
        `INSERT INTO inventory_purchase_drafts (id, tenant_id, number, supplier_id, warehouse_id, status, currency, total_cents, pricing_complete, note, idempotency_key, created_by, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        draftId, t, number, input.supplierId, input.warehouseId, "draft", "CNY", totalCents,
        missing === 0 ? 1 : 0, input.note ?? null, idempotencyKey ?? null,
        input.actor, now, now,
      );
      for (const r of rows) {
        run(
          "INSERT INTO inventory_purchase_draft_items (id, draft_id, product_id, qty, unit_price_cents, amount_cents, pricing_status, note) VALUES (?,?,?,?,?,?,?,?)",
          r.id, draftId, r.productId, r.qty, r.price, r.amount, r.status, r.note,
        );
      }
    });
  } catch (e) {
    // idempotency race: another request created the same key
    if (idempotencyKey && /UNIQUE constraint failed/i.test((e as Error).message)) {
      const existing = get<{ id: string }>(
        "SELECT id FROM inventory_purchase_drafts WHERE tenant_id = ? AND idempotency_key = ?", t, idempotencyKey);
      if (existing) return { draft: loadDraft(t, existing.id)!, created: false, duplicate: true };
    }
    throw e;
  }

  const draft = loadDraft(t, draftId)!;
  appendAudit({
    tenantId: t, actor: input.actor, actorKind: "human", event: "PURCHASE_DRAFT_CREATED",
    object: draftId, detail: `number=${draft.number} supplier=${draft.supplierId} items=${draft.items?.length ?? 0} totalCents=${draft.totalCents}`,
  });
  return { draft, created: true };
}

export interface EditDraftInput {
  tenantId: string;
  actor: string;
  draftId: string;
  supplierId?: string;
  warehouseId?: string;
  note?: string;
  items: Array<{ productId: string; qty: number; unitPriceCents?: number | null; note?: string }>;
}

/**
 * Edit a draft. Only editable in `draft`/`pending_approval`/`rejected` states.
 * Any edit invalidates an existing approval (digest changes) — the draft goes
 * back to `draft` and the old approval is superseded (rejected as invalidated).
 */
export function editDraft(input: EditDraftInput): DraftRow {
  const t = input.tenantId;
  const draft = loadDraft(t, input.draftId);
  if (!draft) throw notFound("采购草稿不存在");
  if (!["draft", "pending_approval", "rejected"].includes(draft.status)) {
    throw conflict(`采购草稿状态为 ${draft.status}，不可编辑`);
  }
  if (!input.items || input.items.length === 0) throw badRequest("采购草稿至少需要一行明细");

  const supplierId = input.supplierId ?? draft.supplierId;
  const warehouseId = input.warehouseId ?? draft.warehouseId;
  if (!get("SELECT 1 FROM suppliers WHERE tenant_id=? AND id=?", t, supplierId)) throw notFound("供应商不存在");
  if (!get("SELECT 1 FROM warehouses WHERE tenant_id=? AND id=?", t, warehouseId)) throw notFound("仓库不存在");

  const seen = new Set<string>();
  for (const it of input.items) {
    if (!get("SELECT 1 FROM products WHERE tenant_id=? AND id=?", t, it.productId)) throw notFound(`产品不存在: ${it.productId}`);
    if (!Number.isInteger(it.qty) || it.qty <= 0) throw badRequest("采购数量必须为正整数");
    if (it.unitPriceCents !== null && it.unitPriceCents !== undefined && (!Number.isFinite(it.unitPriceCents) || it.unitPriceCents < 0)) {
      throw badRequest("单价不能为负");
    }
    if (seen.has(it.productId)) throw badRequest("同一采购草稿中不能重复添加同一产品");
    seen.add(it.productId);
  }

  const now = nowIso();
  withTransaction(() => {
    let totalCents = 0;
    let missing = 0;
    const rows: Array<{ id: string; productId: string; qty: number; price: number | null; amount: number; status: string; note: string | null }> = [];
    for (const it of input.items) {
      const price = typeof it.unitPriceCents === "number" ? Math.floor(it.unitPriceCents) : null;
      if (price === null) missing += 1;
      const amount = price === null ? 0 : price * it.qty;
      if (price !== null) totalCents += amount;
      rows.push({ id: uuid(), productId: it.productId, qty: it.qty, price, amount, status: price === null ? "missing_price" : "quoted", note: it.note ?? null });
    }
    run("DELETE FROM inventory_purchase_draft_items WHERE draft_id = ?", input.draftId);
    for (const r of rows) {
      run("INSERT INTO inventory_purchase_draft_items (id, draft_id, product_id, qty, unit_price_cents, amount_cents, pricing_status, note) VALUES (?,?,?,?,?,?,?,?)",
        r.id, input.draftId, r.productId, r.qty, r.price, r.amount, r.status, r.note);
    }
    // Editing invalidates a previous approval:
    //  - an approved draft could not be edited (blocked above)
    //  - a pending_approval draft's bound approval is superseded
    //  - a rejected draft goes back to draft
    run(
      `UPDATE inventory_purchase_drafts
       SET supplier_id=?, warehouse_id=?, note=?, currency='CNY', total_cents=?, pricing_complete=?,
           status='draft', approval_id=NULL, approval_digest=NULL, error=NULL, updated_at=?
       WHERE tenant_id=? AND id=?`,
      supplierId, warehouseId, input.note ?? draft.note, totalCents, missing === 0 ? 1 : 0, now, t, input.draftId,
    );
  });

  const updated = loadDraft(t, input.draftId)!;
  appendAudit({
    tenantId: t, actor: input.actor, actorKind: "human", event: "PURCHASE_DRAFT_UPDATED",
    object: draft.id,
    detail: `number=${draft.number} totalCents=${updated.totalCents} pricingComplete=${updated.pricingComplete} (previous approval invalidated)`,
  });
  return updated;
}

/**
 * Request human approval for a draft. Creates a bound approval record.
 * Requires: pricing complete (no fabricated prices), draft not executed/cancelled.
 */
export function requestDraftApproval(input: {
  tenantId: string; actor: string; draftId: string;
}): { draft: DraftRow; approvalId: string } {
  const t = input.tenantId;
  const draft = loadDraft(t, input.draftId);
  if (!draft) throw notFound("采购草稿不存在");
  if (draft.status === "executed") throw conflict("采购草稿已执行");
  if (draft.status === "cancelled") throw conflict("采购草稿已取消");
  if (draft.status === "pending_approval") throw conflict("采购草稿已在审批中");
  if (draft.status === "approved") throw conflict("采购草稿已审批通过，可直接执行");
  if (draft.pricingComplete !== 1) {
    throw conflict("采购草稿存在未定价明细，请先补全单价（待询价项不能提交审批）", { reason: "PRICING_INCOMPLETE" });
  }

  const items = draft.items ?? [];
  const args = buildDraftApprovalArgs({
    draftId: draft.id, supplierId: draft.supplierId, warehouseId: draft.warehouseId,
    currency: draft.currency, totalCents: draft.totalCents,
    items: items.map((i) => ({ productId: i.productId, qty: i.qty, unitPriceCents: i.unitPriceCents })),
  });

  const approval = createApproval({
    tenantId: t,
    title: `采购草稿 ${draft.number}: 供应商 ${draft.supplierName ?? draft.supplierId}`,
    tool: DRAFT_TOOL,
    objectType: "purchase_draft",
    objectRef: draft.id,
    args: args as unknown as Record<string, unknown>,
    risk: "R2",
    reason: `采购草稿执行需人工审批（${items.length} 行，合计 ${(draft.totalCents / 100).toFixed(2)} ${draft.currency}）`,
    requestedBy: input.actor,
    policyRevision: POLICY_REVISION,
    ttlMinutes: 120,
  });

  const digest = digestArgs(args);
  const now = nowIso();
  const res = run(
    `UPDATE inventory_purchase_drafts
     SET status='pending_approval', approval_id=?, approval_digest=?, error=NULL, updated_at=?
     WHERE tenant_id=? AND id=? AND status IN ('draft','rejected')`,
    approval.id, digest, now, t, draft.id,
  );
  if (res.changes !== 1) throw conflict("采购草稿状态已变化，无法提交审批");

  appendAudit({
    tenantId: t, actor: input.actor, actorKind: "human", event: "PURCHASE_DRAFT_APPROVAL_REQUESTED",
    object: draft.id, detail: `approval=${approval.id} totalCents=${draft.totalCents}`, decisionId: approval.id,
  });
  return { draft: loadDraft(t, draft.id)!, approvalId: approval.id };
}

/** Reject a draft (human or system). */
export function rejectDraft(input: { tenantId: string; actor: string; draftId: string; reason?: string }): DraftRow {
  const t = input.tenantId;
  const draft = loadDraft(t, input.draftId);
  if (!draft) throw notFound("采购草稿不存在");
  if (draft.status === "executed") throw conflict("采购草稿已执行，不可驳回");
  if (draft.status === "cancelled") throw conflict("采购草稿已取消");
  withTransaction((db) => {
    db.prepare("UPDATE inventory_purchase_drafts SET status='rejected', error=?, updated_at=? WHERE tenant_id=? AND id=? AND status IN ('draft','pending_approval','approved')")
      .run(input.reason ?? "已驳回", nowIso(), t, draft.id);
  });
  appendAudit({
    tenantId: t, actor: input.actor, actorKind: "human", event: "PURCHASE_DRAFT_REJECTED",
    object: draft.id, detail: input.reason ?? "rejected",
  });
  return loadDraft(t, draft.id)!;
}

/** Cancel a draft. Not allowed once executed. */
export function cancelDraft(input: { tenantId: string; actor: string; draftId: string }): DraftRow {
  const t = input.tenantId;
  const draft = loadDraft(t, input.draftId);
  if (!draft) throw notFound("采购草稿不存在");
  if (draft.status === "executed") throw conflict("采购草稿已执行，不可取消");
  if (draft.status === "cancelled") throw conflict("采购草稿已取消");
  withTransaction((db) => {
    db.prepare("UPDATE inventory_purchase_drafts SET status='cancelled', updated_at=? WHERE tenant_id=? AND id=? AND status != 'executed'")
      .run(nowIso(), t, draft.id);
  });
  appendAudit({
    tenantId: t, actor: input.actor, actorKind: "human", event: "PURCHASE_DRAFT_CANCELLED",
    object: draft.id, detail: `number=${draft.number}`,
  });
  return loadDraft(t, draft.id)!;
}

/**
 * Execute an approved draft: consume the approval (must match current digest),
 * create a local purchase order (status=draft), and record the verification
 * result. Idempotent: an executed draft returns its existing result; a second
 * attempt with a consumed approval fails cleanly (no duplicate purchase order).
 */
export function executeDraft(input: {
  tenantId: string; actor: string; draftId: string; approvalId: string;
}): { draft: DraftRow; purchaseOrderId: string; duplicate?: boolean } {
  const t = input.tenantId;
  const draft = loadDraft(t, input.draftId);
  if (!draft) throw notFound("采购草稿不存在");

  // idempotent: already executed -> return the recorded result, no new PO
  if (draft.status === "executed") {
    if (!draft.purchaseOrderId) throw conflict("采购草稿已执行但缺少采购单记录");
    return { draft, purchaseOrderId: draft.purchaseOrderId, duplicate: true };
  }
  if (draft.status === "cancelled") throw conflict("采购草稿已取消");
  if (draft.status === "rejected") throw conflict("采购草稿已驳回");
  if (draft.status !== "approved") throw conflict(`采购草稿状态为 ${draft.status}，需先审批通过`);

  const items = draft.items ?? [];
  if (items.length === 0) throw conflict("采购草稿没有明细");
  for (const it of items) {
    if (it.unitPriceCents === null || it.pricingStatus !== "quoted") {
      throw conflict("采购草稿存在未定价明细，不能执行", { reason: "PRICING_INCOMPLETE" });
    }
  }

  // Recompute the digest from the CURRENT draft data and require approval match.
  // consumeApproval itself validates tool + args_digest + approved status.
  const currentArgs = buildDraftApprovalArgs({
    draftId: draft.id, supplierId: draft.supplierId, warehouseId: draft.warehouseId,
    currency: draft.currency, totalCents: draft.totalCents,
    items: items.map((i) => ({ productId: i.productId, qty: i.qty, unitPriceCents: i.unitPriceCents })),
  });

  // If the draft was edited after approval its status is no longer approved;
  // additionally the approval's bound digest must match the current args.
  let consumed = false;
  try {
    consumeApproval(input.approvalId, t, DRAFT_TOOL, currentArgs as unknown as Record<string, unknown>);
    consumed = true;
  } catch (e) {
    const msg = (e as Error).message;
    run("UPDATE inventory_purchase_drafts SET error=?, updated_at=? WHERE tenant_id=? AND id=?", msg, nowIso(), t, draft.id);
    throw e;
  }
  void consumed;

  // Atomic execute: CAS approved -> executed and create the local PO in one tx
  let purchaseOrderId = "";
  let number = "";
  try {
    withTransaction((db) => {
      const claim = db.prepare(
        "UPDATE inventory_purchase_drafts SET status='executed', executed_at=?, updated_at=? WHERE tenant_id=? AND id=? AND status='approved'",
      ).run(nowIso(), nowIso(), t, draft.id);
      if (Number(claim.changes ?? 0) !== 1) throw conflict("采购草稿状态已变化，无法执行");

      purchaseOrderId = uuid();
      const now = nowIso();
      const count = Number((db.prepare("SELECT COUNT(*) AS n FROM purchase_orders WHERE tenant_id = ?").get(t) as { n: number })?.n ?? 0);
      number = `PO-${new Date().getUTCFullYear()}-${String(count + 1).padStart(4, "0")}`;
      db.prepare(
        `INSERT INTO purchase_orders (id, tenant_id, number, supplier_id, status, currency, total_cents, owner, order_date, arrival_date, note, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        purchaseOrderId, t, number, draft.supplierId, "draft", draft.currency, draft.totalCents,
        input.actor, now.slice(0, 10), null,
        `由采购草稿 ${draft.number} 执行生成（本地采购单草稿，尚未发送供应商）`, now, now,
      );
      for (const it of items) {
        db.prepare(
          "INSERT INTO purchase_order_lines (id, order_id, product_id, qty, unit_price_cents, amount_cents) VALUES (?,?,?,?,?,?)",
        ).run(uuid(), purchaseOrderId, it.productId, it.qty, Number(it.unitPriceCents), Number(it.amountCents));
      }
      const verification = {
        verifiedAt: nowIso(),
        itemsCount: items.length,
        totalCents: draft.totalCents,
        purchaseOrderNumber: number,
        purchaseOrderStatus: "draft",
        stockChanged: false,
        note: "本地采购单草稿已创建；未收货、未改变库存，也未向供应商发送任何订单",
      };
      db.prepare("UPDATE inventory_purchase_drafts SET purchase_order_id=?, result_json=?, error=NULL, updated_at=? WHERE tenant_id=? AND id=?")
        .run(purchaseOrderId, JSON.stringify(verification), nowIso(), t, draft.id);
    });
  } catch (e) {
    const msg = (e as Error).message;
    run("UPDATE inventory_purchase_drafts SET error=?, updated_at=? WHERE tenant_id=? AND id=?", msg, nowIso(), t, draft.id);
    throw e;
  }

  appendAudit({
    tenantId: t, actor: input.actor, actorKind: "human", event: "PURCHASE_DRAFT_EXECUTED",
    object: draft.id, decisionId: input.approvalId,
    detail: `number=${draft.number} purchaseOrder=${number} localPO=1 supplierSent=0`,
  });
  appendAudit({
    tenantId: t, actor: input.actor, actorKind: "human", event: "PURCHASE_ORDER_CREATED",
    object: purchaseOrderId, decisionId: input.approvalId,
    detail: `${number} from draft ${draft.number} (local draft PO, not sent to supplier)`,
  });

  return { draft: loadDraft(t, draft.id)!, purchaseOrderId };
}





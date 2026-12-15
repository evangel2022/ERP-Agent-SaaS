/**
 * Approval centre — requests bind to a concrete tool + args digest.
 *
 * A decision can only be applied to a `pending` request, and only by a user
 * with `write:approvals`. `decide` never executes anything: the caller (the
 * agent runtime or an HTTP handler) must additionally verify that the
 * approval's args digest matches the intended action before proceeding.
 */
import { getRoute, postRoute } from "../http.js";
import { all, get, run, withTransaction } from "../db/client.js";
import { notFound, conflict } from "../lib/errors.js";
import { requirePermission } from "../lib/auth.js";
import { appendAudit } from "../lib/audit.js";
import { asObject, str, requireId } from "../lib/validate.js";
import { nowIso, uuid, digestArgs } from "../lib/util.js";

export interface ApprovalDraft {
  tenantId: string;
  title: string;
  tool: string;
  objectType: string;
  objectRef: string;
  args: Record<string, unknown>;
  risk: string;
  reason: string;
  requestedBy: string;
  policyRevision: string;
  ttlMinutes: number;
  runId?: string;
  stepId?: string;
}

export function createApproval(draft: ApprovalDraft): {
  id: string; argsDigest: string; status: string; expiresAt: string;
} {
  const id = uuid();
  const now = nowIso();
  const expiresAt = new Date(Date.now() + draft.ttlMinutes * 60000).toISOString();
  const argsJson = JSON.stringify(draft.args);
  const argsDigest = digestArgs(draft.args);
  run(
    `INSERT INTO approvals (id, tenant_id, title, tool, object_type, object_ref, args_json, args_digest,
      risk, reason, status, requested_by, requested_at, expires_at, policy_revision, run_id, step_id)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    id, draft.tenantId, draft.title, draft.tool, draft.objectType, draft.objectRef,
    argsJson, argsDigest, draft.risk, draft.reason, "pending", draft.requestedBy, now,
    expiresAt, draft.policyRevision, draft.runId ?? null, draft.stepId ?? null,
  );
  run("INSERT INTO approval_history (id, approval_id, ts, actor, event, detail) VALUES (?,?,?,?,?,?)",
    uuid(), id, now, draft.requestedBy, "requested", draft.reason);
  return { id, argsDigest, status: "pending", expiresAt };
}

export function getApprovalRow(id: string, tenantId: string): Record<string, unknown> | undefined {
  return get<Record<string, unknown>>("SELECT * FROM approvals WHERE tenant_id = ? AND id = ?", tenantId, id);
}

export function decideApproval(id: string, tenantId: string, decision: "approved" | "rejected", actor: string, note?: string): void {
  withTransaction(() => {
    const row = get<{ status: string; expires_at: string }>("SELECT status, expires_at FROM approvals WHERE tenant_id=? AND id=?", tenantId, id);
    if (!row) throw notFound("审批请求不存在");
    if (row.status !== "pending") throw conflict(`审批状态为 ${row.status}，无法再次处理`);
    if (new Date(row.expires_at).getTime() < Date.now()) {
      run("UPDATE approvals SET status='expired' WHERE id=? AND tenant_id=?", id, tenantId);
      throw conflict("审批请求已过期");
    }
    run("UPDATE approvals SET status=?, decided_by=?, decided_at=? WHERE id=? AND tenant_id=?",
      decision, actor, nowIso(), id, tenantId);
    run("INSERT INTO approval_history (id, approval_id, ts, actor, event, detail) VALUES (?,?,?,?,?,?)",
      uuid(), id, nowIso(), actor, decision, note ?? null);
  });
}

/** Verify that the approval covers exactly these args, and mark it consumed. */
export function consumeApproval(id: string, tenantId: string, tool: string, args: Record<string, unknown>): void {
  withTransaction(() => {
    const row = get<{ status: string; args_digest: string; tool: string }>(
      "SELECT status, args_digest, tool FROM approvals WHERE tenant_id=? AND id=?", tenantId, id);
    if (!row) throw notFound("审批请求不存在");
    if (row.status !== "approved") throw conflict(`审批状态为 ${row.status}，不可执行`);
    if (row.tool !== tool) throw conflict("审批绑定的工具与要执行的操作不一致");
    if (row.args_digest !== digestArgs(args)) throw conflict("审批绑定的参数与要执行的操作不一致");
    run("UPDATE approvals SET status='consumed' WHERE id=? AND tenant_id=?", id, tenantId);
    run("INSERT INTO approval_history (id, approval_id, ts, actor, event, detail) VALUES (?,?,?,?,?,?)",
      uuid(), id, nowIso(), "system", "consumed", tool);
  });
}

const mapApproval = (r: Record<string, unknown>) => ({
  id: r.id, title: r.title, tool: r.tool,
  objectType: r.object_type, objectRef: r.object_ref,
  args: JSON.parse(String(r.args_json)),
  argsDigest: r.args_digest, risk: r.risk, reason: r.reason,
  status: r.status, requestedBy: r.requested_by, requestedAt: r.requested_at,
  expiresAt: r.expires_at, decidedBy: r.decided_by, decidedAt: r.decided_at,
  policyRevision: r.policy_revision, runId: r.run_id, stepId: r.step_id,
});

export function registerApprovalRoutes(): void {
  getRoute("/api/approvals", (ctx) => {
    const t = ctx.session!.tenantId;
    const status = ctx.query.get("status") ?? "";
    const rows = all<Record<string, unknown>>("SELECT * FROM approvals WHERE tenant_id = ? ORDER BY requested_at DESC", t);
    const items = rows.map(mapApproval).filter((a) => !status || a.status === status);
    return {
      approvals: items,
      counts: rows.reduce<Record<string, number>>((acc, r) => {
        acc[String(r.status)] = (acc[String(r.status)] ?? 0) + 1;
        return acc;
      }, {}),
    };
  }, { perm: "read:all" });

  getRoute("/api/approvals/:id", (ctx) => {
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "approval id");
    const row = getApprovalRow(id, t);
    if (!row) throw notFound("审批请求不存在");
    const history = all<Record<string, unknown>>(
      "SELECT id, ts, actor, event, detail FROM approval_history WHERE approval_id = ? ORDER BY ts ASC", id);
    return { approval: mapApproval(row), history };
  }, { perm: "read:all" });

  postRoute("/api/approvals/:id/decide", (ctx) => {
    requirePermission(ctx.session!, "write:approvals");
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "approval id");
    const body = asObject(ctx.body);
    const decision = str(body, "decision");
    if (decision !== "approved" && decision !== "rejected") {
      throw conflict("decision 必须为 approved 或 rejected");
    }
    const note = str(body, "note", { optional: true });
    decideApproval(id, t, decision, ctx.session!.email, note);
    // OSS 0.3.0: if this approval is bound to a purchase draft (object_type =
    // 'purchase_draft'), keep the draft status in sync so the execute route
    // can see `approved` / `rejected`. Plain SQL to avoid a circular import.
    try {
      const approval = get<{ object_type: string; object_ref: string }>(
        "SELECT object_type, object_ref FROM approvals WHERE tenant_id = ? AND id = ?", t, id);
      if (approval?.object_type === "purchase_draft") {
        run(
          `UPDATE inventory_purchase_drafts
           SET status = ?, updated_at = ?
           WHERE tenant_id = ? AND id = ? AND approval_id = ? AND status = 'pending_approval'`,
          decision === "approved" ? "approved" : "rejected",
          nowIso(), t, approval.object_ref, id,
        );
      }
    } catch { /* best-effort draft sync for non-draft approvals */ }
    appendAudit({
      tenantId: t, actor: ctx.session!.email, actorKind: "human",
      event: decision === "approved" ? "APPROVAL_GRANTED" : "APPROVAL_REJECTED",
      object: id, detail: `decision=${decision}`, decisionId: id,
    });
    const row = getApprovalRow(id, t)!;
    return { approval: mapApproval(row) };
  }, { perm: "write:approvals" });
}

/**
 * OSS 0.3.3 (P0) — System maintenance / recovery event routes.
 *
 *   GET  /api/audit/integrity                 (read:audit)  — 5-state integrity semantics
 *   GET  /api/system-events                   (read:audit)  — list system/recovery events
 *   POST /api/system-events/recovery          (write:audit-system, admin only) — record a recovery event
 *   POST /api/system-events/maintenance       (write:audit-system, admin only) — record a maintenance event
 *
 * Security boundaries:
 *   • `write:audit-system` is granted ONLY to admin (see PERMISSIONS).
 *   • Agents have no tool that can reach this route (tool allow-list excludes it).
 *   • The route never inserts into the business `audit_events` chain and never
 *     touches `audit_state`; it only appends to the separate `system_events` ledger.
 *   • `occurred_at` is server-set (real time); a client-supplied time is rejected.
 *   • Duplicate submissions are idempotent (existing row returned, duplicate:true).
 *   • On failure the route throws (no fake success).
 */
import { getRoute, postRoute } from "../http.js";
import { asObject, str } from "../lib/validate.js";
import { requirePermission } from "../lib/auth.js";
import { badRequest } from "../lib/errors.js";
import { verifyAuditIntegrity } from "../lib/audit-integrity.js";
import {
  recordSystemEvent, listSystemEvents, verifySystemChain,
  type SystemEventType,
} from "../lib/system-events.js";

const RECOVERY_OPERATIONS = new Set([
  "delete_audit_window", "delete_test_data", "reapply_migration",
  "restore_from_backup", "anchor_reset", "other",
]);

function requireNoBackdatedTime(body: Record<string, unknown>): void {
  // A recovery event must not carry a client-supplied historical timestamp.
  if (body.occurred_at !== undefined || body.occurredAt !== undefined) {
    throw badRequest("occurred_at 由服务端写入，不接受客户端提供的历史时间戳");
  }
}

function requireValidEvidence(body: Record<string, unknown>): string {
  const ref = str(body, "evidenceReference", { optional: true }) || "";
  if (!ref.trim()) throw badRequest("evidenceReference 必填（指向事故/恢复证据，如 docs/oss032-post-audit-001/）");
  if (ref.length > 500) throw badRequest("evidenceReference 过长");
  return ref;
}

function requireValidScope(body: Record<string, unknown>): string {
  const affected = str(body, "affectedScope", { optional: true }) || "";
  if (!affected.trim()) throw badRequest("affectedScope 必填（说明受影响的表/范围/时间窗）");
  return affected;
}

export function registerSystemEventRoutes(): void {
  // ---- audit integrity with 5-state semantics (no single boolean) ----
  getRoute("/api/audit/integrity", (ctx) => {
    const t = ctx.session!.tenantId;
    const r = verifyAuditIntegrity(t);
    return {
      tenantId: r.tenantId,
      statuses: r.statuses,
      flags: r.flags,
      chain: r.chain,
      historyNote: r.historyNote,
      recoveryEvents: r.recoveryEvents,
      systemChain: r.systemChain,
    };
  }, { perm: "read:audit" });

  // ---- list system events (read) ----
  getRoute("/api/system-events", (ctx) => {
    const t = ctx.session!.tenantId;
    const events = listSystemEvents({ scope: "global", limit: 100 })
      .concat(listSystemEvents({ scope: t, limit: 100 }));
    return {
      events,
      globalChain: verifySystemChain("global"),
      tenantChain: verifySystemChain(t),
    };
  }, { perm: "read:audit" });

  // ---- record a DATABASE_RECOVERY event (admin only) ----
  postRoute("/api/system-events/recovery", (ctx) => {
    requirePermission(ctx.session!, "write:audit-system");
    const body = asObject(ctx.body);
    requireNoBackdatedTime(body);
    const operation = str(body, "recoveryOperation", { optional: true }) || "other";
    if (!RECOVERY_OPERATIONS.has(operation)) throw badRequest("recoveryOperation 不合法");
    const evidenceReference = requireValidEvidence(body);
    const affectedScope = requireValidScope(body);
    const reason = str(body, "reason", { optional: true }) || "";
    if (!reason.trim()) throw badRequest("reason 必填");

    const result = recordSystemEvent({
      scope: "global",
      eventType: "DATABASE_RECOVERY",
      actor: ctx.session!.email,
      actorKind: "admin",
      tenantId: ctx.session!.tenantId,
      recoveryOperation: operation,
      reason,
      affectedScope,
      evidenceReference,
      previousChainStatus: str(body, "previousChainStatus", { optional: true }) || null,
      resultingChainStatus: str(body, "resultingChainStatus", { optional: true }) || null,
      integrityStatus: str(body, "integrityStatus", { optional: true }) || null,
    });
    return { event: result.event, duplicate: result.duplicate };
  }, { perm: "write:audit-system" });

  // ---- record a SYSTEM_MAINTENANCE event (admin only) ----
  postRoute("/api/system-events/maintenance", (ctx) => {
    requirePermission(ctx.session!, "write:audit-system");
    const body = asObject(ctx.body);
    requireNoBackdatedTime(body);
    const operation = str(body, "recoveryOperation", { optional: true }) || "other";
    const evidenceReference = str(body, "evidenceReference", { optional: true }) || "";
    const affectedScope = str(body, "affectedScope", { optional: true }) || "";
    const reason = str(body, "reason", { optional: true }) || "";
    if (!affectedScope.trim()) throw badRequest("affectedScope 必填");
    const eventType: SystemEventType = "SYSTEM_MAINTENANCE";
    const result = recordSystemEvent({
      scope: "global",
      eventType,
      actor: ctx.session!.email,
      actorKind: "admin",
      tenantId: ctx.session!.tenantId,
      recoveryOperation: operation,
      reason,
      affectedScope,
      evidenceReference: evidenceReference || null,
      previousChainStatus: str(body, "previousChainStatus", { optional: true }) || null,
      resultingChainStatus: str(body, "resultingChainStatus", { optional: true }) || null,
      integrityStatus: str(body, "integrityStatus", { optional: true }) || null,
    });
    return { event: result.event, duplicate: result.duplicate };
  }, { perm: "write:audit-system" });
}

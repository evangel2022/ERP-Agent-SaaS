/**
 * OSS 0.3.3 (P0) — System maintenance / recovery event ledger.
 *
 * Separate from the business audit chain (`audit_events`). Recovery / maintenance
 * / integrity events are recorded here so they:
 *   • never enter the business audit history (no inserted/backdated rows),
 *   • never overwrite the business chain anchor (`audit_state`),
 *   • are themselves hash-chained per scope and tamper-evident.
 *
 * Permission boundary:
 *   • only the server-side system path (`recordSystemEvent`) writes here;
 *   • there is NO user-facing write route that normal users or agents can call —
 *     an authenticated admin-only route exists, guarded by `write:audit-system`
 *     (admin only) and by an explicit `source: 'admin'` assertion;
 *   • agents have no tool for this ledger (allow-list does not include it).
 *
 * `occurred_at` is always the real recording time (nowIso()); historical facts
 * are carried in `affected_scope` / `evidence_reference` only — never backdated.
 */
import { all, get, run } from "../db/client.js";
import { canonicalJson, nowIso, sha256, uuid } from "./util.js";

export type SystemEventType =
  | "SYSTEM_MAINTENANCE"
  | "DATABASE_RECOVERY"
  | "AUDIT_VERIFICATION"
  | "AUDIT_INTEGRITY_ANOMALY";

export interface SystemEventInput {
  /** 'global' by default; a tenant id scopes the event to that tenant. */
  scope?: string;
  eventType: SystemEventType;
  /** Real executing principal. Must be 'system' or an admin email (validated by caller). */
  actor: string;
  actorKind?: "system" | "admin";
  tenantId?: string | null;
  recoveryOperation?: string | null;
  reason?: string | null;
  affectedScope?: string | null;
  evidenceReference?: string | null;
  previousChainStatus?: string | null;
  resultingChainStatus?: string | null;
  integrityStatus?: string | null;
}

export interface SystemEventRow {
  id: string;
  scope: string;
  chainSeq: number;
  eventType: SystemEventType;
  occurredAt: string;
  actor: string;
  actorKind: string;
  tenantId: string | null;
  recoveryOperation: string | null;
  reason: string | null;
  affectedScope: string | null;
  evidenceReference: string | null;
  previousChainStatus: string | null;
  resultingChainStatus: string | null;
  integrityStatus: string | null;
  prevHash: string;
  hash: string;
  createdAt: string;
}

const GENESIS = "GENESIS";

function hashPayload(p: Record<string, unknown>): string {
  return sha256(canonicalJson(p));
}

function rowPayload(r: Record<string, unknown>, scope: string): Record<string, unknown> {
  return {
    id: r.id, scope, chain_seq: r.chain_seq, event_type: r.event_type,
    occurred_at: r.occurred_at, actor: r.actor, actor_kind: r.actor_kind,
    tenant_id: r.tenant_id ?? null, recovery_operation: r.recovery_operation ?? null,
    reason: r.reason ?? null, affected_scope: r.affected_scope ?? null,
    evidence_reference: r.evidence_reference ?? null,
    previous_chain_status: r.previous_chain_status ?? null,
    resulting_chain_status: r.resulting_chain_status ?? null,
    integrity_status: r.integrity_status ?? null,
    prev_hash: r.prev_hash,
  };
}

function mapRow(r: Record<string, unknown>): SystemEventRow {
  return {
    id: String(r.id), scope: String(r.scope), chainSeq: Number(r.chain_seq),
    eventType: r.event_type as SystemEventType, occurredAt: String(r.occurred_at),
    actor: String(r.actor), actorKind: String(r.actor_kind),
    tenantId: (r.tenant_id as string | null) ?? null,
    recoveryOperation: (r.recovery_operation as string | null) ?? null,
    reason: (r.reason as string | null) ?? null,
    affectedScope: (r.affected_scope as string | null) ?? null,
    evidenceReference: (r.evidence_reference as string | null) ?? null,
    previousChainStatus: (r.previous_chain_status as string | null) ?? null,
    resultingChainStatus: (r.resulting_chain_status as string | null) ?? null,
    integrityStatus: (r.integrity_status as string | null) ?? null,
    prevHash: String(r.prev_hash), hash: String(r.hash), createdAt: String(r.created_at),
  };
}

/**
 * Append a system event to the maintenance ledger (hash-chained per scope).
 * Idempotent: a duplicate (scope, eventType, recoveryOperation, evidenceReference)
 * returns the existing row with `duplicate: true` instead of writing twice.
 * Never throws away a failure silently — DB errors propagate to the caller.
 */
export function recordSystemEvent(input: SystemEventInput): { event: SystemEventRow; duplicate: boolean } {
  const scope = input.scope ?? "global";
  // Idempotency check
  const existing = get<Record<string, unknown>>(
    `SELECT * FROM system_events
     WHERE scope = ? AND event_type = ?
       AND COALESCE(recovery_operation, '') = COALESCE(?, '')
       AND COALESCE(evidence_reference, '') = COALESCE(?, '')`,
    scope, input.eventType, input.recoveryOperation ?? null, input.evidenceReference ?? null,
  );
  if (existing) return { event: mapRow(existing), duplicate: true };

  const head = get<{ chain_seq: number; hash: string }>(
    "SELECT chain_seq, hash FROM system_events WHERE scope = ? ORDER BY chain_seq DESC LIMIT 1", scope,
  );
  const chainSeq = (head?.chain_seq ?? 0) + 1;
  const prevHash = head?.hash ?? GENESIS;
  const id = uuid();
  const occurredAt = nowIso(); // real recording time — never backdated
  const payload = {
    id, scope, chain_seq: chainSeq, event_type: input.eventType,
    occurred_at: occurredAt, actor: input.actor, actor_kind: input.actorKind ?? "system",
    tenant_id: input.tenantId ?? null, recovery_operation: input.recoveryOperation ?? null,
    reason: input.reason ?? null, affected_scope: input.affectedScope ?? null,
    evidence_reference: input.evidenceReference ?? null,
    previous_chain_status: input.previousChainStatus ?? null,
    resulting_chain_status: input.resultingChainStatus ?? null,
    integrity_status: input.integrityStatus ?? null,
    prev_hash: prevHash,
  };
  const hash = hashPayload(payload);
  try {
    run(
      `INSERT INTO system_events (id, scope, chain_seq, event_type, occurred_at, actor, actor_kind,
         tenant_id, recovery_operation, reason, affected_scope, evidence_reference,
         previous_chain_status, resulting_chain_status, integrity_status, prev_hash, hash, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, scope, chainSeq, input.eventType, occurredAt, input.actor, input.actorKind ?? "system",
      input.tenantId ?? null, input.recoveryOperation ?? null, input.reason ?? null,
      input.affectedScope ?? null, input.evidenceReference ?? null,
      input.previousChainStatus ?? null, input.resultingChainStatus ?? null, input.integrityStatus ?? null,
      prevHash, hash, occurredAt,
    );
  } catch (e) {
    // Unique race → return the now-existing row (still no duplicate write).
    if (/UNIQUE constraint failed/i.test((e as Error).message)) {
      const again = get<Record<string, unknown>>(
        `SELECT * FROM system_events WHERE scope = ? AND event_type = ?
           AND COALESCE(recovery_operation,'') = COALESCE(?,'')
           AND COALESCE(evidence_reference,'') = COALESCE(?,'')`,
        scope, input.eventType, input.recoveryOperation ?? null, input.evidenceReference ?? null,
      );
      if (again) return { event: mapRow(again), duplicate: true };
    }
    throw e;
  }
  const row = get<Record<string, unknown>>("SELECT * FROM system_events WHERE id = ?", id)!;
  return { event: mapRow(row), duplicate: false };
}

export function listSystemEvents(opts: { scope?: string; tenantId?: string; eventType?: SystemEventType; limit?: number } = {}): SystemEventRow[] {
  const params: unknown[] = [];
  let where = "WHERE 1=1";
  if (opts.scope) { where += " AND scope = ?"; params.push(opts.scope); }
  if (opts.tenantId) { where += " AND tenant_id = ?"; params.push(opts.tenantId); }
  if (opts.eventType) { where += " AND event_type = ?"; params.push(opts.eventType); }
  const rows = all<Record<string, unknown>>(
    `SELECT * FROM system_events ${where} ORDER BY occurred_at DESC, chain_seq DESC LIMIT ?`,
    ...(params as never[]), Math.min(500, opts.limit ?? 200),
  );
  return rows.map((r) => mapRow(r));
}

export interface SystemChainVerification {
  scope: string;
  ok: boolean;
  rows: number;
  brokenAt?: number;
  reason?: "hash_mismatch" | "prev_hash_mismatch" | "sequence_gap";
}

/** Verify the system-event hash chain for a scope. */
export function verifySystemChain(scope = "global"): SystemChainVerification {
  const rows = all<Record<string, unknown>>(
    "SELECT * FROM system_events WHERE scope = ? ORDER BY chain_seq ASC", scope,
  );
  let prev = GENESIS;
  let expectedSeq = 1;
  for (const r of rows) {
    if (Number(r.chain_seq) !== expectedSeq) {
      return { scope, ok: false, rows: rows.length, brokenAt: expectedSeq, reason: "sequence_gap" };
    }
    const expected = hashPayload(rowPayload(r, scope));
    if (r.hash !== expected) {
      return { scope, ok: false, rows: rows.length, brokenAt: Number(r.chain_seq), reason: "hash_mismatch" };
    }
    if (r.prev_hash !== prev) {
      return { scope, ok: false, rows: rows.length, brokenAt: Number(r.chain_seq), reason: "prev_hash_mismatch" };
    }
    prev = String(r.hash);
    expectedSeq += 1;
  }
  return { scope, ok: true, rows: rows.length };
}

/** Whether a recovery event (DATABASE_RECOVERY) is recorded for a tenant/scope. */
export function hasRecoveryRecord(scope = "global"): boolean {
  const row = get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM system_events WHERE scope = ? AND event_type = 'DATABASE_RECOVERY'", scope,
  );
  return Number(row?.n ?? 0) > 0;
}

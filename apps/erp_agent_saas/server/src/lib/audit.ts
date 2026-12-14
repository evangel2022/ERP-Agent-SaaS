/**
 * Audit ledger — append-only, per-tenant hash chain (OSS 0.2.0 hardened).
 *
 *   hash = H(prev_hash || canonical(event))
 *   H = sha256, or HMAC-SHA256 when AUDIT_SECRET is configured.
 *
 * Tamper detection:
 *   • content change  → hash mismatch at that row
 *   • reordering      → prev_hash mismatch / seq discontinuity
 *   • truncation      → compares row count + head hash against `audit_state`
 *   • whole-chain rewrite → only detectable with an HMAC key (AUDIT_SECRET)
 *     held outside the database; otherwise the anchor still detects edits to
 *     the state row only if the attacker forgets it (documented limitation).
 *
 * Nothing in the application updates or deletes audit rows — no UPDATE or
 * DELETE statement exists for `audit_events`.
 */
import { createHmac } from "node:crypto";
import { all, get, run } from "../db/client.js";
import { canonicalJson, nowIso, uuid, sha256 } from "./util.js";
import { config } from "../config.js";

export type ActorKind = "human" | "agent" | "system";

export interface AuditInput {
  tenantId: string;
  actor: string;
  actorKind: ActorKind;
  event: string;
  object?: string;
  detail?: string;
  decisionId?: string;
}

function chainHash(payload: Record<string, unknown>): string {
  const body = canonicalJson(payload);
  if (config.auditSecret) {
    return "hmac:" + createHmac("sha256", config.auditSecret).update(body).digest("hex");
  }
  return sha256(body);
}

function recordForHash(r: Record<string, unknown>, tenantId: string): Record<string, unknown> {
  return {
    id: r.id, tenant_id: tenantId, ts: r.ts, seq: r.seq,
    actor: r.actor, actor_kind: r.actor_kind, event: r.event,
    object: r.object ?? null, detail: r.detail ?? null,
    decision_id: r.decision_id ?? null, prev_hash: r.prev_hash,
  };
}

function updateAnchor(tenantId: string, count: number, headHash: string): void {
  run(
    `INSERT INTO audit_state (tenant_id, head_hash, event_count, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET head_hash = excluded.head_hash, event_count = excluded.event_count, updated_at = excluded.updated_at`,
    tenantId, headHash, count, nowIso(),
  );
}

export function appendAudit(input: AuditInput): { id: string; seq: number; hash: string } {
  const head = get<{ seq: number; hash: string }>(
    "SELECT seq, hash FROM audit_events WHERE tenant_id = ? ORDER BY seq DESC LIMIT 1",
    input.tenantId,
  );
  const seq = (head?.seq ?? 0) + 1;
  const prevHash = head?.hash ?? "GENESIS";
  const id = uuid();
  const ts = nowIso();
  const payload = {
    id,
    tenant_id: input.tenantId,
    ts,
    seq,
    actor: input.actor,
    actor_kind: input.actorKind,
    event: input.event,
    object: input.object ?? null,
    detail: input.detail ?? null,
    decision_id: input.decisionId ?? null,
    prev_hash: prevHash,
  };
  const hash = chainHash(payload);
  run(
    `INSERT INTO audit_events (id, tenant_id, ts, seq, actor, actor_kind, event, object, detail, decision_id, prev_hash, hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, input.tenantId, ts, seq, input.actor, input.actorKind,
    input.event, input.object ?? null, input.detail ?? null,
    input.decisionId ?? null, prevHash, hash,
  );
  updateAnchor(input.tenantId, seq, hash);
  return { id, seq, hash };
}

export function listAudit(tenantId: string, limit = 200): Array<Record<string, unknown>> {
  return all(
    `SELECT id, ts, seq, actor, actor_kind AS actorKind, event, object, detail,
            decision_id AS decisionId, prev_hash AS prevHash, hash
     FROM audit_events WHERE tenant_id = ? ORDER BY seq DESC LIMIT ?`,
    tenantId, limit,
  );
}

export interface ChainVerification {
  ok: boolean;
  checked: number;
  brokenAt?: number;
  /** detected kind of tampering, if any */
  reason?: "hash_mismatch" | "sequence_gap" | "truncated" | "anchor_mismatch" | "prev_hash_mismatch";
  anchor: { present: boolean; count?: number; headHash?: string; countMatches?: boolean; headMatches?: boolean };
  keyed: boolean;
}

/**
 * Verify the hash chain integrity for a tenant, including truncation and
 * reordering detection against the persisted anchor in `audit_state`.
 */
export function verifyAuditChain(tenantId: string): ChainVerification {
  const rows = all<Record<string, unknown>>(
    `SELECT id, ts, seq, actor, actor_kind, event, object, detail, decision_id, prev_hash, hash
     FROM audit_events WHERE tenant_id = ? ORDER BY seq ASC`,
    tenantId,
  );
  const keyed = Boolean(config.auditSecret);

  let prev = "GENESIS";
  let expectedSeq = 1;
  for (const r of rows) {
    if (Number(r.seq) !== expectedSeq) {
      return {
        ok: false, checked: rows.length, brokenAt: expectedSeq,
        reason: "sequence_gap", keyed,
        anchor: anchorInfo(tenantId, rows),
      };
    }
    const expected = chainHash(recordForHash(r, tenantId));
    if (r.hash !== expected) {
      return {
        ok: false, checked: rows.length, brokenAt: Number(r.seq),
        reason: r.prev_hash !== prev ? "prev_hash_mismatch" : "hash_mismatch",
        keyed, anchor: anchorInfo(tenantId, rows),
      };
    }
    if (r.prev_hash !== prev) {
      return {
        ok: false, checked: rows.length, brokenAt: Number(r.seq),
        reason: "prev_hash_mismatch", keyed, anchor: anchorInfo(tenantId, rows),
      };
    }
    prev = String(r.hash);
    expectedSeq += 1;
  }

  // truncation / anchor comparison
  const anchor = get<{ head_hash: string; event_count: number }>(
    "SELECT head_hash, event_count FROM audit_state WHERE tenant_id = ?", tenantId,
  );
  if (!anchor) {
    // legacy tenant without an anchor row: chain verified but anchoring was never recorded
    return { ok: true, checked: rows.length, keyed, anchor: { present: false } };
  }
  const countMatches = Number(anchor.event_count) === rows.length;
  const headMatches = anchor.head_hash === (rows.length ? String(rows[rows.length - 1].hash) : "GENESIS");
  if (!countMatches || !headMatches) {
    return {
      ok: false, checked: rows.length, reason: !countMatches ? "truncated" : "anchor_mismatch",
      keyed,
      anchor: { present: true, count: Number(anchor.event_count), headHash: String(anchor.head_hash), countMatches, headMatches },
    };
  }
  return {
    ok: true, checked: rows.length, keyed,
    anchor: { present: true, count: Number(anchor.event_count), headHash: String(anchor.head_hash), countMatches: true, headMatches: true },
  };
}

function anchorInfo(tenantId: string, rows: Array<Record<string, unknown>>): ChainVerification["anchor"] {
  const anchor = get<{ head_hash: string; event_count: number }>(
    "SELECT head_hash, event_count FROM audit_state WHERE tenant_id = ?", tenantId,
  );
  if (!anchor) return { present: false };
  return {
    present: true,
    count: Number(anchor.event_count),
    headHash: String(anchor.head_hash),
    countMatches: Number(anchor.event_count) === rows.length,
    headMatches: anchor.head_hash === (rows.length ? String(rows[rows.length - 1].hash) : "GENESIS"),
  };
}

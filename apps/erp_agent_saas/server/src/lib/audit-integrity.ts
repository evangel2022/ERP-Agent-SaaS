/**
 * OSS 0.3.3 (P0) — Audit integrity semantics.
 *
 * `verifyAuditChain` keeps its boolean (`ok`) for existing callers, but the
 * overall audit status is expressed as **four independent boolean flags** plus
 * a derived status — never as one boolean:
 *
 *   CHAIN_VALID        — the current chain hashes + anchor verify.
 *   HISTORY_COMPLETE   — there is sufficient evidence the history is complete
 *                        (baseline recorded at seed and never revoked/changed).
 *   HISTORY_UNKNOWN    — history completeness cannot be proven (e.g. the
 *                        v0.3.2 incident where audit rows were deleted and the
 *                        anchor was reset).
 *   INTEGRITY_BROKEN   — an actual integrity anomaly was detected.
 *   RECOVERY_RECORDED  — a verifiable recovery event exists in the system ledger.
 *
 * For the v0.3.2 incident the correct answer is:
 *   CHAIN_VALID = true, HISTORY_COMPLETE = false, HISTORY_UNKNOWN = true,
 *   INTEGRITY_BROKEN = false, RECOVERY_RECORDED = (see ledger).
 */
import { get } from "../db/client.js";
import { verifyAuditChain, type ChainVerification } from "./audit.js";
import { hasRecoveryRecord, listSystemEvents, verifySystemChain } from "./system-events.js";

export type AuditIntegrityStatus =
  | "CHAIN_VALID"
  | "HISTORY_COMPLETE"
  | "HISTORY_UNKNOWN"
  | "INTEGRITY_BROKEN"
  | "RECOVERY_RECORDED";

export interface AuditIntegrityResult {
  tenantId: string;
  chain: ChainVerification;
  /** Independent flags — do not collapse into one boolean. */
  flags: {
    CHAIN_VALID: boolean;
    HISTORY_COMPLETE: boolean;
    HISTORY_UNKNOWN: boolean;
    INTEGRITY_BROKEN: boolean;
    RECOVERY_RECORDED: boolean;
  };
  statuses: AuditIntegrityStatus[];
  /** Human-readable explanation of why history completeness is (not) proven. */
  historyNote: string;
  /** Recovery events recorded for this tenant/global scope (newest first, capped). */
  recoveryEvents: ReturnType<typeof listSystemEvents>;
  systemChain: ReturnType<typeof verifySystemChain>;
}

/**
 * Evaluate the audit state for a tenant.
 *
 * `historyBaseline` is read from a `settings`-like marker recorded at seed
 * time; we look for an AUDIT_HISTORY_BASELINE system event. When the baseline
 * event exists AND the chain is valid AND no recovery/integrity-anomaly event
 * exists, history is considered COMPLETE. Otherwise it is UNKNOWN (we never
 * claim completeness without evidence).
 */
export function verifyAuditIntegrity(tenantId: string): AuditIntegrityResult {
  const chain = verifyAuditChain(tenantId);

  const baseline = get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM system_events
     WHERE scope = ? AND event_type = 'SYSTEM_MAINTENANCE' AND recovery_operation = 'history_baseline'`,
    tenantId,
  );
  const baselineExists = Number(baseline?.n ?? 0) > 0;

  const recovery = hasRecoveryRecord("global") || hasRecoveryRecord(tenantId);
  const anomaly = get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM system_events
     WHERE (scope = ? OR scope = 'global') AND event_type = 'AUDIT_INTEGRITY_ANOMALY'`,
    tenantId,
  );
  const hasAnomaly = Number(anomaly?.n ?? 0) > 0;

  const CHAIN_VALID = chain.ok;
  const INTEGRITY_BROKEN = !chain.ok || hasAnomaly;
  // History is only provable when: chain is valid, a baseline exists, and
  // there is no recovery event / anomaly that could have removed history.
  const HISTORY_COMPLETE = CHAIN_VALID && baselineExists && !recovery && !hasAnomaly;
  const HISTORY_UNKNOWN = !HISTORY_COMPLETE;
  const RECOVERY_RECORDED = recovery;

  const statuses: AuditIntegrityStatus[] = [];
  if (CHAIN_VALID) statuses.push("CHAIN_VALID");
  if (HISTORY_COMPLETE) statuses.push("HISTORY_COMPLETE");
  if (HISTORY_UNKNOWN) statuses.push("HISTORY_UNKNOWN");
  if (INTEGRITY_BROKEN) statuses.push("INTEGRITY_BROKEN");
  if (RECOVERY_RECORDED) statuses.push("RECOVERY_RECORDED");

  let historyNote: string;
  if (!CHAIN_VALID) {
    historyNote = `当前审计链完整性校验失败（${chain.reason ?? "unknown"}），不能证明历史记录完整。`;
  } else if (HISTORY_COMPLETE) {
    historyNote = "当前链可验证，且存在 seed 基线且无恢复/异常事件，历史完整性视为完整。";
  } else {
    historyNote = "当前链可验证（CHAIN_VALID），但历史完整性未知（HISTORY_UNKNOWN）：存在恢复/异常事件或缺少历史基线，无法证明历史记录完整。";
  }

  return {
    tenantId,
    chain,
    flags: { CHAIN_VALID, HISTORY_COMPLETE, HISTORY_UNKNOWN, INTEGRITY_BROKEN, RECOVERY_RECORDED },
    statuses,
    historyNote,
    recoveryEvents: listSystemEvents({ scope: "global", eventType: "DATABASE_RECOVERY", limit: 50 })
      .concat(listSystemEvents({ scope: tenantId, eventType: "DATABASE_RECOVERY", limit: 50 }))
      .slice(0, 50),
    systemChain: verifySystemChain("global"),
  };
}

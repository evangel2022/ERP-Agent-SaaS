-- OSS 0.3.3 (P0): system maintenance / recovery event ledger.
--
-- This is a SEPARATE, append-only ledger from the business audit chain
-- (`audit_events`). Recovery / maintenance / integrity events must NEVER be
-- inserted into the business chain history nor overwrite its anchor.
--
-- Each row is hash-chained per scope (global chain by default) so the system
-- event history itself is tamper-evident. `event_type` distinguishes:
--   SYSTEM_MAINTENANCE | DATABASE_RECOVERY | AUDIT_VERIFICATION | AUDIT_INTEGRITY_ANOMALY
--
-- Rows are immutable: the application only INSERTs (no UPDATE/DELETE).
-- `occurred_at` is always the real recording time — historical timestamps may
-- be carried in `affected_scope`/`reason` only as provenance, never faked as
-- the record time.

CREATE TABLE IF NOT EXISTS system_events (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL DEFAULT 'global',        -- 'global' | tenant id
  chain_seq INTEGER NOT NULL,
  event_type TEXT NOT NULL,                    -- SYSTEM_MAINTENANCE | DATABASE_RECOVERY | AUDIT_VERIFICATION | AUDIT_INTEGRITY_ANOMALY
  occurred_at TEXT NOT NULL,                   -- real time of this record (never backdated)
  actor TEXT NOT NULL,                         -- executing principal (e.g. 'system' / admin email)
  actor_kind TEXT NOT NULL DEFAULT 'system',   -- system | admin
  tenant_id TEXT,                              -- applicable tenant, when scoped
  recovery_operation TEXT,                     -- e.g. 'delete_audit_window' | 'reapply_migration'
  reason TEXT,
  affected_scope TEXT,                         -- JSON/text: tables, seq ranges, window
  evidence_reference TEXT,                     -- file/path/hash reference to evidence
  previous_chain_status TEXT,                  -- CHAIN_VALID | INTEGRITY_BROKEN | HISTORY_UNKNOWN ...
  resulting_chain_status TEXT,
  integrity_status TEXT,                       -- CHAIN_VALID | HISTORY_COMPLETE | HISTORY_UNKNOWN | INTEGRITY_BROKEN
  prev_hash TEXT NOT NULL,
  hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_system_events_scope ON system_events(scope, chain_seq);
CREATE INDEX IF NOT EXISTS idx_system_events_type ON system_events(tenant_id, event_type);
CREATE INDEX IF NOT EXISTS idx_system_events_time ON system_events(occurred_at);
-- Idempotency: a recovery operation (type + operation + evidence ref) can only
-- be recorded once per scope, preventing duplicate-submission corruption.
CREATE UNIQUE INDEX IF NOT EXISTS ux_system_events_dedupe
  ON system_events(scope, event_type, COALESCE(recovery_operation, ''), COALESCE(evidence_reference, ''));

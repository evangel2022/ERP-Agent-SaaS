-- 002_security.sql
-- OSS 0.2.0 — credential hardening, login throttling, audit chain state.

-- forced password change on first login; password_updated_at for audit
ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN password_updated_at TEXT;

-- failed-login tracking (per email, no password material stored)
CREATE TABLE IF NOT EXISTS login_attempts (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  ip TEXT,
  success INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_login_attempts_email ON login_attempts(email, created_at);

-- audit chain anchor: persisted head + count so deletion / truncation is detectable
CREATE TABLE IF NOT EXISTS audit_state (
  tenant_id TEXT PRIMARY KEY,
  head_hash TEXT NOT NULL,
  event_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

-- token revocation support: 'logout' rows keep a cut-off so older tokens die
CREATE TABLE IF NOT EXISTS token_revocations (
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  revoked_before TEXT NOT NULL,
  reason TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, user_id)
);

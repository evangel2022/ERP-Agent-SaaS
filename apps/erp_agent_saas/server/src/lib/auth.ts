/**
 * Authentication + RBAC (OSS 0.2.0 hardened).
 *
 *   • opaque bearer tokens, stored only as sha256 hashes
 *   • login throttling (failed attempts per email, lockout window)
 *   • token expiry, per-user revocation cut-off ("logout all")
 *   • forced password change after first login / password reset
 *   • every request resolves a `SessionContext { user, tenantId, role }`
 *   • permission checks are done per route from the role table below
 */
import { get, run, all } from "../db/client.js";
import { config } from "../config.js";
import { forbidden, unauthorized, HttpError } from "../lib/errors.js";
import { hashToken, newToken, nowIso, verifyPassword, hashPassword } from "../lib/util.js";
import { appendAudit } from "../lib/audit.js";
import { uuid } from "../lib/util.js";

export type Role = "admin" | "sales" | "finance" | "procurement" | "warehouse" | "agent_operator" | "hr";

export interface SessionContext {
  userId: string;
  tenantId: string;
  email: string;
  name: string;
  role: Role;
  mustChangePassword: boolean;
}

/**
 * What each role may do. Kept small and explicit.
 * Note: HR data is additionally gated by `read:hr` / `write:hr`.
 */
export const PERMISSIONS: Record<Role, string[]> = {
  admin: [
    "read:all", "write:parties", "write:products", "write:orders", "write:stock",
    "write:invoices", "write:approvals", "write:users", "run:agent", "read:audit",
    "write:production", "read:hr", "write:hr", "write:automation", "write:notifications",
    // OSS 0.3.3: system maintenance / recovery events (admin only; never granted to agents)
    "write:audit-system",
  ],
  sales: [
    "read:all", "write:parties", "write:orders", "write:approvals", "run:agent", "read:audit",
    "write:notifications",
  ],
  finance: [
    "read:all", "write:invoices", "write:approvals", "write:orders", "run:agent", "read:audit",
    "write:notifications",
  ],
  procurement: [
    "read:all", "write:parties", "write:products", "write:orders", "write:approvals", "run:agent",
    "read:audit", "write:notifications",
  ],
  warehouse: [
    "read:all", "write:stock", "write:orders", "read:audit", "write:production", "write:notifications",
  ],
  hr: [
    "read:all", "read:hr", "write:hr", "write:notifications", "read:audit",
  ],
  agent_operator: [
    "read:all", "run:agent", "read:audit", "write:production", "read:hr", "write:automation",
  ],
};

export function hasPermission(role: Role, perm: string): boolean {
  return (PERMISSIONS[role] ?? []).includes(perm);
}

export function requirePermission(ctx: SessionContext, perm: string): void {
  if (!hasPermission(ctx.role, perm)) {
    throw forbidden(`Role "${ctx.role}" lacks permission "${perm}"`);
  }
}

/** HR data is sensitive: only roles with read:hr may see it. */
export function requireHrAccess(ctx: SessionContext, write = false): void {
  if (write) requirePermission(ctx, "write:hr");
  else requirePermission(ctx, "read:hr");
}

// -------------------------------------------------------------- sessions ---

export function issueToken(userId: string, tenantId: string): { token: string; expiresAt: string } {
  const { token, hash } = newToken();
  const days = Number.isFinite(config.sessionDays) ? config.sessionDays : 7;
  const expires = new Date(Date.now() + days * 86400000).toISOString();
  run(
    "INSERT INTO sessions (token_hash, user_id, tenant_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)",
    hash, userId, tenantId, nowIso(), expires,
  );
  return { token, expiresAt: expires };
}

export function resolveToken(token: string): SessionContext | null {
  const row = get<{
    user_id: string; tenant_id: string; expires_at: string; created_at: string;
    email: string; name: string; role: string; active: number; must_change_password: number;
  }>(
    `SELECT s.user_id, s.tenant_id, s.expires_at, s.created_at, u.email, u.name, u.role, u.active, u.must_change_password
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`,
    hashToken(token),
  );
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) return null;
  if (!row.active) return null;

  // per-user revocation cut-off ("logout all") — tokens issued before it are dead
  const rev = get<{ revoked_before: string }>(
    "SELECT revoked_before FROM token_revocations WHERE tenant_id = ? AND user_id = ?",
    row.tenant_id, row.user_id,
  );
  if (rev && new Date(row.created_at).getTime() < new Date(rev.revoked_before).getTime()) return null;

  return {
    userId: row.user_id, tenantId: row.tenant_id, email: row.email,
    name: row.name, role: row.role as Role,
    mustChangePassword: Boolean(row.must_change_password),
  };
}

export function revokeToken(token: string): void {
  run("DELETE FROM sessions WHERE token_hash = ?", hashToken(token));
}

export const logoutSession = revokeToken;

/** Revoke every session of a user (invalidate tokens issued before now). */
export function revokeAllSessions(tenantId: string, userId: string, reason = "logout_all"): void {
  const now = nowIso();
  run(
    `INSERT INTO token_revocations (tenant_id, user_id, revoked_before, reason, created_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(tenant_id, user_id) DO UPDATE SET revoked_before = excluded.revoked_before, reason = excluded.reason, created_at = excluded.created_at`,
    tenantId, userId, now, reason, now,
  );
}

// ------------------------------------------------------ login throttling ---

export interface LoginThrottleState {
  locked: boolean;
  failures: number;
  retryAfterSeconds: number;
}

export function getThrottleState(email: string): LoginThrottleState {
  const windowMs = config.loginWindowMinutes * 60000;
  const lockMs = config.loginLockMinutes * 60000;
  const since = new Date(Date.now() - windowMs).toISOString();
  const rows = all<{ created_at: string; success: number }>(
    "SELECT created_at, success FROM login_attempts WHERE email = ? AND created_at >= ? ORDER BY created_at DESC",
    email, since,
  );
  // failures are counted since the latest success or within the window
  let failures = 0;
  let lastFailureAt: number | null = null;
  for (const r of rows) {
    if (r.success === 1) break;
    failures += 1;
    if (lastFailureAt === null) lastFailureAt = new Date(r.created_at).getTime();
  }
  if (failures >= config.loginMaxAttempts) {
    const unlockAt = (lastFailureAt ?? Date.now()) + lockMs;
    return {
      locked: unlockAt > Date.now(),
      failures,
      retryAfterSeconds: Math.max(1, Math.ceil((unlockAt - Date.now()) / 1000)),
    };
  }
  return { locked: false, failures, retryAfterSeconds: 0 };
}

function recordAttempt(email: string, ip: string | null, success: boolean): void {
  run(
    "INSERT INTO login_attempts (id, email, ip, success, created_at) VALUES (?, ?, ?, ?, ?)",
    uuid(), email, ip, success ? 1 : 0, nowIso(),
  );
}

// ----------------------------------------------------------------- login ---

export type LoginResult =
  | { ok: true; token: string; expiresAt: string; user: SessionContext; mustChangePassword: boolean }
  | { ok: false; code: "INVALID_CREDENTIALS" | "LOCKED" | "DISABLED"; message: string; retryAfterSeconds?: number };

export function login(email: string, password: string, ip: string | null = null): LoginResult {
  const norm = email.trim().toLowerCase();
  const throttle = getThrottleState(norm);
  if (throttle.locked) {
    recordAttempt(norm, ip, false);
    return {
      ok: false, code: "LOCKED",
      message: `尝试次数过多，请在 ${Math.ceil(throttle.retryAfterSeconds / 60)} 分钟后重试`,
      retryAfterSeconds: throttle.retryAfterSeconds,
    };
  }

  const user = get<{
    id: string; tenant_id: string; email: string; name: string;
    password_hash: string; role: string; active: number; must_change_password: number;
  }>(
    "SELECT id, tenant_id, email, name, password_hash, role, active, must_change_password FROM users WHERE email = ? LIMIT 1",
    norm,
  );

  // constant-ish path: always run the hash comparison to reduce timing signal
  const ok = user ? verifyPassword(password, user.password_hash) : verifyPassword(password, "$scrypt$00$00");

  if (!user || !ok) {
    recordAttempt(norm, ip, false);
    // generic message: never reveal whether the email exists
    return { ok: false, code: "INVALID_CREDENTIALS", message: "邮箱或密码不正确" };
  }
  if (!user.active) {
    recordAttempt(norm, ip, false);
    return { ok: false, code: "DISABLED", message: "账号已停用" };
  }

  recordAttempt(norm, ip, true);
  const { token, expiresAt } = issueToken(user.id, user.tenant_id);
  run("UPDATE users SET last_login_at = ? WHERE id = ?", nowIso(), user.id);

  const mustChange = Boolean(user.must_change_password);
  appendAudit({
    tenantId: user.tenant_id, actor: user.email, actorKind: "human",
    event: "USER_LOGIN", object: user.id, detail: `role=${user.role} must_change=${mustChange}`,
  });
  return {
    ok: true, token, expiresAt,
    user: {
      userId: user.id, tenantId: user.tenant_id, email: user.email, name: user.name,
      role: user.role as Role, mustChangePassword: mustChange,
    },
    mustChangePassword: mustChange,
  };
}

// ------------------------------------------------------ password changes ---

export interface PasswordPolicyResult {
  ok: boolean;
  message?: string;
}

/** Minimum password policy: ≥ 12 chars, not the old default patterns. */
export function checkPasswordPolicy(password: string): PasswordPolicyResult {
  if (typeof password !== "string" || password.length < 12) {
    return { ok: false, message: "密码至少需要 12 位" };
  }
  if (password.length > 200) return { ok: false, message: "密码过长" };
  const lower = password.toLowerCase();
  const banned = ["admin12345", "demo12345", "password", "123456", "changeme"];
  if (banned.some((b) => lower.includes(b))) {
    return { ok: false, message: "密码不能包含默认密码或常见弱口令" };
  }
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length;
  if (kinds < 3) {
    return { ok: false, message: "密码需包含大小写字母、数字、符号中的至少三类" };
  }
  return { ok: true };
}

/** Change own password; clears must_change_password and revokes other sessions. */
export function changePassword(
  userId: string,
  tenantId: string,
  currentPassword: string | null,
  newPassword: string,
): { ok: true } | { ok: false; code: string; message: string } {
  const user = get<{ id: string; email: string; password_hash: string; tenant_id: string; must_change_password: number }>(
    "SELECT id, email, password_hash, tenant_id, must_change_password FROM users WHERE id = ? AND tenant_id = ?",
    userId, tenantId,
  );
  if (!user) return { ok: false, code: "NOT_FOUND", message: "用户不存在" };

  // If a current password is supplied, it must match (unless it's a forced first change?
  // No: always require it when supplied; for forced change the caller may omit it,
  // but we require it for defence in depth).
  if (currentPassword !== null && currentPassword !== undefined && currentPassword !== "") {
    if (!verifyPassword(currentPassword, user.password_hash)) {
      return { ok: false, code: "INVALID_CREDENTIALS", message: "当前密码不正确" };
    }
  } else {
    return { ok: false, code: "BAD_REQUEST", message: "需要提供当前密码" };
  }

  const policy = checkPasswordPolicy(newPassword);
  if (!policy.ok) return { ok: false, code: "BAD_REQUEST", message: policy.message ?? "密码不符合要求" };
  if (newPassword === currentPassword) {
    return { ok: false, code: "BAD_REQUEST", message: "新密码不能与当前密码相同" };
  }

  run(
    "UPDATE users SET password_hash = ?, must_change_password = 0, password_updated_at = ? WHERE id = ?",
    hashPassword(newPassword), nowIso(), userId,
  );
  // revoke all OTHER sessions by bumping cutoff; caller re-issues a fresh token
  revokeAllSessions(tenantId, userId, "password_changed");
  appendAudit({
    tenantId, actor: user.email, actorKind: "human", event: "PASSWORD_CHANGED", object: userId,
    detail: "password rotated; other sessions revoked",
  });
  return { ok: true };
}

/** Admin reset: force a user to change password at next login. */
export function forcePasswordReset(tenantId: string, targetUserId: string, actorEmail: string): void {
  run(
    "UPDATE users SET must_change_password = 1 WHERE id = ? AND tenant_id = ?",
    targetUserId, tenantId,
  );
  appendAudit({
    tenantId, actor: actorEmail, actorKind: "human", event: "PASSWORD_RESET_FORCED",
    object: targetUserId, detail: "must change password at next login",
  });
}

export function authEnabled(): boolean {
  return config.authRequired;
}

export function bearerFromHeader(header: string | string[] | undefined): string | null {
  const h = Array.isArray(header) ? header[0] : header;
  if (!h) return null;
  const m = h.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : null;
}

export { forbidden, unauthorized, HttpError };



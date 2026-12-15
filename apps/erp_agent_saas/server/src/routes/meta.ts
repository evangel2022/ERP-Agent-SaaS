/** Meta + authentication routes (OSS 0.2.1). */
import { getRoute, postRoute } from "../http.js";
import { badRequest, unauthorized, HttpError } from "../lib/errors.js";
import {
  login, logoutSession, bearerFromHeader, requirePermission,
  changePassword, revokeAllSessions, forcePasswordReset, getThrottleState,
} from "../lib/auth.js";
import { config } from "../config.js";
import { get, all, run } from "../db/client.js";
import { asObject, str } from "../lib/validate.js";
import { nowIso } from "../lib/util.js";
import { appendAudit } from "../lib/audit.js";

export function registerMetaRoutes(): void {
  getRoute("/api/health", () => ({
    ok: true,
    service: "erp-agent-saas-api",
    version: "0.3.4",
    time: new Date().toISOString(),
  }), { public: true });

  getRoute("/api/meta", () => ({
    name: "ERP Agent SaaS",
    version: "0.3.4",
    authRequired: config.authRequired,
    llmProvider: config.llmProvider,
    llmConfigured: config.llmProvider !== "none",
    auditChainKeyed: Boolean(config.auditSecret),
    implemented: {
      finance: true,
      sales: true,
      purchasing: true,
      inventory: true,
      parties: true,
      products: true,
      approvals: true,
      audit: true,
      agentRuntime: true,
      copilotRuleBased: true,
      copilotLlm: config.llmProvider !== "none",
      production: true,
      hr: true,
      financialStatements: true,
      automationRules: true,
      notifications: true,
      search: true,
      inventoryIntelligence: true,
      replenishmentEngine: true,
      purchaseDrafts: true,
      agentPurchaseApproval: true,
    },
    notImplemented: {
      payments: "付款/转账/银行账户操作永久禁止 Agent 自主执行",
      payroll: "工资/社保/银行账户等敏感人事信息不在首版默认范围内",
      productionScheduling: "高级排产优化未实现（基础工单/工序/BOM 已实现）",
      tlsMfa: "生产级 TLS、MFA、SSO 尚未实现",
      supplierTransmission: "采购草稿执行仅创建本地采购单草稿，不向供应商发送外部订单",
      demandForecast: "历史需求不足时降级为规则型补货建议；无统计/ML 预测模型",
    },
  }), { public: true });

  postRoute("/api/auth/login", (ctx) => {
    const body = asObject(ctx.body);
    const email = str(body, "email", { max: 200 });
    const password = str(body, "password", { max: 200 });
    const ip = (ctx.req.headers["x-forwarded-for"] as string | undefined)?.split(",")[0]?.trim() ?? null;
    const result = login(email, password, ip);
    if (!result.ok) {
      if (result.code === "LOCKED") {
        throw new HttpError(429, "RATE_LIMITED", result.message, { retryAfterSeconds: result.retryAfterSeconds });
      }
      throw new HttpError(401, "INVALID_CREDENTIALS", result.message);
    }
    const tenant = get<{ name: string; slug: string }>("SELECT name, slug FROM tenants WHERE id = ?", result.user.tenantId);
    return {
      token: result.token,
      expiresAt: result.expiresAt,
      mustChangePassword: result.mustChangePassword,
      user: {
        id: result.user.userId,
        email: result.user.email,
        name: result.user.name,
        role: result.user.role,
        mustChangePassword: result.mustChangePassword,
      },
      tenant: tenant ? { id: result.user.tenantId, ...tenant } : null,
    };
  }, { public: true });

  postRoute("/api/auth/logout", (ctx) => {
    const token = bearerFromHeader(ctx.req.headers.authorization);
    if (token) logoutSession(token);
    return { ok: true };
  }, { public: true });

  getRoute("/api/auth/me", (ctx) => {
    const session = ctx.session!;
    const tenant = get<{ name: string; slug: string; plan: string; currency: string }>(
      "SELECT name, slug, plan, currency FROM tenants WHERE id = ?", session.tenantId);
    const accessible = all<{ id: string; name: string; slug: string }>(
      "SELECT id, name, slug FROM tenants ORDER BY name");
    return {
      user: {
        id: session.userId, email: session.email, name: session.name, role: session.role,
        mustChangePassword: session.mustChangePassword,
      },
      tenant: tenant ? { ...tenant, id: session.tenantId } : null,
      tenants: accessible.map((t) => ({ ...t, current: t.id === session.tenantId })),
    };
  });

  /** Change own password. Required at first login (mustChangePassword). */
  postRoute("/api/auth/change-password", (ctx) => {
    const body = asObject(ctx.body);
    const currentPassword = str(body, "currentPassword", { max: 200 });
    const newPassword = str(body, "newPassword", { max: 200 });
    const result = changePassword(ctx.session!.userId, ctx.session!.tenantId, currentPassword, newPassword);
    if (!result.ok) {
      throw new HttpError(400, result.code, result.message);
    }
    // issue a fresh token for the current session
    const { issueToken } = requireAuthModule();
    const fresh = issueToken(ctx.session!.userId, ctx.session!.tenantId);
    return { ok: true, token: fresh.token, expiresAt: fresh.expiresAt, mustChangePassword: false };
  });

  /** Revoke all sessions of the current user (including this one). */
  postRoute("/api/auth/logout-all", (ctx) => {
    revokeAllSessions(ctx.session!.tenantId, ctx.session!.userId, "logout_all");
    appendAudit({
      tenantId: ctx.session!.tenantId, actor: ctx.session!.email, actorKind: "human",
      event: "LOGOUT_ALL", object: ctx.session!.userId, detail: "all sessions revoked",
    });
    return { ok: true };
  });

  /** Issue another token for the same session (not an authentication bypass). */
  postRoute("/api/auth/refresh", (ctx) => {
    const { issueToken } = requireAuthModule();
    const fresh = issueToken(ctx.session!.userId, ctx.session!.tenantId);
    return { token: fresh.token, expiresAt: fresh.expiresAt };
  });

  /** Admin: force a user to change their password at next login. */
  postRoute("/api/users/:id/force-password-reset", (ctx) => {
    requirePermission(ctx.session!, "write:users");
    const id = ctx.params.id;
    const target = get<{ id: string; email: string }>("SELECT id, email FROM users WHERE id = ? AND tenant_id = ?", id, ctx.session!.tenantId);
    if (!target) throw new HttpError(404, "NOT_FOUND", "用户不存在");
    forcePasswordReset(ctx.session!.tenantId, id, ctx.session!.email);
    return { ok: true };
  });

  /** Current user's sessions (token hashes are not exposed). */
  getRoute("/api/auth/sessions", (ctx) => {
    const rows = all<{ created_at: string; expires_at: string }>(
      "SELECT created_at, expires_at FROM sessions WHERE user_id = ? AND tenant_id = ? ORDER BY created_at DESC",
      ctx.session!.userId, ctx.session!.tenantId,
    );
    return {
      sessions: rows.map((r) => ({ createdAt: r.created_at, expiresAt: r.expires_at, expired: new Date(r.expires_at).getTime() < Date.now() })),
    };
  });

  /** Throttle status for an email (no user enumeration: always returns a generic shape). */
  getRoute("/api/auth/throttle", (ctx) => {
    const email = (ctx.query.get("email") ?? "").trim().toLowerCase();
    if (!email) throw badRequest("Missing email");
    const st = getThrottleState(email);
    return { locked: st.locked, retryAfterSeconds: st.retryAfterSeconds };
  }, { public: true });

  getRoute("/api/tenants", (ctx) => {
    const rows = all<{ id: string; name: string; slug: string; plan: string; currency: string }>(
      "SELECT id, name, slug, plan, currency FROM tenants ORDER BY name");
    return { tenants: rows.map((t) => ({ ...t, current: t.id === ctx.session!.tenantId })) };
  });

  postRoute("/api/tenants/switch", () => {
    throw badRequest("跨租户切换需要独立账号登录；当前 MVP 不支持同一会话切换租户");
  }, { perm: "read:all" });
}

/** small indirection to avoid a circular import at module init in some bundles */
function requireAuthModule() {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return { issueToken };
}

import { issueToken } from "../lib/auth.js";






